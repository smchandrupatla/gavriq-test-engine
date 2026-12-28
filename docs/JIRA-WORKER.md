# Jira worker: operating notes

The Jira worker is a loop that takes open issues from Sand Bench's Jira project **KAN**
(https://gavriqlabsglobal.atlassian.net), completes thin ones, fixes or builds them in Sand Bench, writes and fixes the test
cases that prove the change, and closes an issue only when a check made by code (not by a model) proves the full record.
The code is in `apps/jira-worker/src/`; the design is `docs/superpowers/specs/2026-12-23-jira-worker-design.md`.

Jira has no credentials on this machine. Every Jira read and write is made by a headless `claude -p` run through the
claude.ai Atlassian connector, which acts as the owner. **So every comment, label and status change the worker makes appears
under the owner's own Jira account.** The worker's comments always start with `Jira worker:` so they can be told apart.

## What it does on its own, and what waits for you

- **On its own, end to end, every open KAN issue it may take** (owner decision 2026-12-28: "the idle worker should pick
  up Jira or the KAN issues without any external intervention"): Bugs, Tasks, Stories, Features, Epics, large work and
  security-sensitive work alike. Pick, review (missing parts of the description are added below the original text, never
  replacing it; the review is the plan), claim, implement in a fresh worktree, a separate review of the diff, local
  checks, pull requests, wait for the merge agents, rebuild the local Sand Bench, roll new test cases into the engine,
  rerun, record, close. **`worker-go` is no longer needed** and the worker no longer adds `needs-go-ahead`. The worker
  still never adds `worker-go` (the code refuses to), and it never merges: its pull requests wait for the merge agents.
  An issue an earlier version left planned with `needs-go-ahead` is found by the next search of its type and built from
  its saved plan; the old label stays on it.
- **Only while the engine has room.** Before it takes a new issue the worker asks the engine
  (`GET /api/v1/workers/allocation`) and goes on only when at least `--min-idle-workers` (default 5) of its workers are
  idle and at most `--max-queued` (default 20) runs are queued. Otherwise, or when the engine does not answer, it logs
  why and sleeps `--idle-min`. An issue already in work, and the proof of merged ones, carry on regardless.
- Issues that cannot be reproduced, duplicates, "works as designed" and non-code Tasks are never closed by the worker: it
  posts what it found and labels them `needs-owner`.
- **A description the worker cannot complete waits for you, before anything is built.** After the review the code reads
  the description by form, not by meaning: each part of the checklist needs a line of its own, a heading that is the
  label or a line that starts with the label and a colon, with text under or after it (a Bug: Steps to reproduce, Test
  data, Expected result, Actual result, Where seen, Evidence; every other type: Goal, Who it is for, Acceptance criteria,
  Scope and non-goals, Affected screens or APIs, How it will be tested; a few fixed other names also count, listed in
  `apps/jira-worker/src/completeness.ts`). When parts are still missing after the review, the worker reviews the issue
  once more and names them to that run. When they are still missing after the second review it posts which parts are
  missing and labels the issue `needs-owner`: no plan, no worktree, no claim and no code before that. The closing check
  reads the description the same way, so such an issue could never have been closed.
- Issues assigned to someone else are left alone. The worker knows your Atlassian account id only from the environment
  variable `JIRA_WORKER_ACCOUNT_ID` (put it in the engine's `.env`); without it, every assigned issue counts as someone
  else's, including your own (the worker warns at start-up when it is not set).
- Issues whose title starts with `[IMP-…]` mirror a spec of Sand Bench's own improvement loop. The worker reads where that
  spec sits on Sand Bench `origin/main` (`improvements/new/`, `in-progress/`, `completed/` or `done/`, as
  `scripts/improvement-loop.mjs` in the Sand Bench repository moves them) and skips the issue while the spec is in progress,
  and for good once it is completed. A spec in `incomplete/` or outside these folders counts as unknown, and the issue may
  be taken. When the listing itself fails (no fetch, a broken clean worktree) every `[IMP-…]` issue is passed over for now,
  as if its spec were in progress; it is not remembered as skipped, so the next cycle after a listing works can take it.
- **Order:** Bugs first, then Tasks, then every other type; inside each, High before Low and oldest first. The worker
  asks Jira for one of these three groups at a time: at most 20 issues, in that order (the search itself carries
  `ORDER BY priority DESC, created ASC`), without the issues it already works on or has set aside. The page is 20
  because the Atlassian connector saves a longer answer to a file, and the search run cannot read a file (the number is
  `PICK_PAGE_SIZE` in `apps/jira-worker/src/pick.ts`; see residual risk 23). It goes on to the
  next group only when the page of the one before holds nothing it can take, so a Task is taken only when no Bug can
  be, and a Story only when no Bug and no Task can be. A cycle with nothing to take makes three searches (three Claude
  runs) before it sleeps.

## Start, stop, status

Once this code is merged, from the engine checkout (`D:\smchandrupatla\gavriq-test-engine`), in Git Bash:

```
.tmp/start-loop.sh jira-worker --import tsx apps/jira-worker/src/worker.ts
```

`.tmp/start-loop.sh` always changes to the main checkout `/d/smchandrupatla/gavriq-test-engine` first, loads its `.env`
(carriage returns stripped) and appends the output to `logs/jira-worker.out` and `logs/jira-worker.err` there. The worker
also writes its own timestamped log to `logs/jira-worker.log`; no log is rotated, so trimming them is the operator's.
`npm run start:jira-worker` starts it in the foreground but does **not** load `.env`: `JIRA_WORKER_ACCOUNT_ID` and
`SEED_TOKEN` are then missing unless exported in the shell.

**The three checkouts.** The worker needs the engine checkout, the real Sand Bench checkout and the clean Sand Bench worktree,
each a git checkout (a `.git` folder or file). By default the engine is the checkout the code itself is in, and the two
Sand Bench ones are `sand-bench-enterprise` and `sbe-local-stack` beside it. Every mode that works (not `--status`,
`--forget` or `--dry-run`) refuses to start, exit code 2, naming the missing path, unless all three exist, and also when
the clean worktree is the real checkout or lies inside it, or either Sand Bench path is the engine checkout. These are
compared as real paths, so a junction or link to the real checkout given as the clean worktree is refused too (the
rebuild would otherwise check out `main` in the real checkout). **Until this
code is merged it lives only in the worktree `.worktrees\jira-worker`**, where the defaults point at folders that do not
exist. Start it from there, in Git Bash, with the engine's `.env` loaded first (otherwise `JIRA_WORKER_ACCOUNT_ID` and
`SEED_TOKEN` are missing) and the paths given:

```
set -a; . <(sed 's/\r$//' /d/smchandrupatla/gavriq-test-engine/.env); set +a
node --import tsx apps/jira-worker/src/worker.ts --once --engine-root D:/smchandrupatla/gavriq-test-engine \
  --sand-bench-real D:/smchandrupatla/sand-bench-enterprise --sand-bench-clean D:/smchandrupatla/sbe-local-stack
```

(`.tmp/start-loop.sh` cannot start the worktree's code: it always runs from the main checkout.) The state, stop, lock and
log files are then the named engine root's.

- **Stop:** create the stop file `logs/jira-worker.stop`. The worker finishes the step it is in and exits 0. The idle
  sleep and the merge wait end within seconds; a step can still be long: a Claude run up to its stage limit (45 minutes
  for implement), a rebuild up to about two hours, and the reruns of a proof, which are the longest.
  **The reruns are a row of waits of up to 90 minutes each, and the stop is not looked at during a wait.** Count them:
  - One engine run for each application and environment the issue's cases run on, so up to three with the table as
    it is (the local Sand Bench, the local Test Engine, the staging copy of the Test Engine; see "Each case is run on
    an environment the worker may use for its application" under "The proof window"). The stop is looked at before
    the second and before the third of these waits.
  - After the last of them the stop is not looked at until the failed cases are through the engine's case-fix path
    (on purpose: a stop there would be recorded as a failed proof, costing an attempt and posting a misleading
    comment). Every run that had a failed case gets one case-fix call, and a call is two waits: the engine's fix
    loop, then the fresh run of the same cases.
  - So a stop made during the last run's wait can take the rest of that wait and two more waits for every run with a
    failed case: at worst 90 + 3 × 180 = 630 minutes (ten and a half hours) for an issue with three runs, and 270
    minutes for an issue with one. A stop made during an earlier run's wait takes effect when that wait ends.
  - The linked cases are counted the same way, later, at `proved`: the stop is looked at before each of their waits
    and once before their first case-fix call, not between the calls. From that look on it can take two waits for
    every linked run with a failed case, at worst 3 × 180 = 540 minutes.

  **The stop file is the clean way to stop.** Ctrl+C in the terminal also asks the worker
  to stop after the current step, but it reaches the command running at that moment too (a docker build, git, a unit test
  run): that command dies and its step fails, which can cost the issue an attempt. A second Ctrl+C exits with exit code
  130 as soon as the worker gets control back (progress is saved after every step, so a restart resumes). **Remove the stop
  file before starting again:** while it exists the worker does not start.
  **A stop does not keep an issue untouched once its review has started.** The review is one step, one Claude run, and
  it writes to Jira at the end of that run: the parts it adds below the description, the label `worker-reviewed` and
  its comment. A stop file made while a review runs takes effect after it: the review finishes and writes, then the
  worker stops. The first live run showed this. Only `--dry-run` writes nothing to Jira.
- **Status:** `node --import tsx apps/jira-worker/src/worker.ts --status` prints the number of issues in each stage, every
  parked issue with its reason, and any issue an earlier version left planned (the next pick builds it). While the worker waits after an
  environment fault it also prints how many faults in a row there were, until when nothing is tried and why; and after the
  worker stopped itself, when and why. It reads the state file only.
- **One cycle:** `--once` runs one cycle and stops. **One cycle is not one issue, and a later cycle can take a new
  issue.** A cycle carries on the issue that is in work until its pull requests are merged, an attempt fails, or the
  issue is parked or waits for you. When no issue is in work, the cycle proves the merged ones, but only when a proof
  window is open: the proof gap has passed and the engine queue is quiet, which means not one execution other than
  the worker's own is queued, preparing or running (see "The proof window"). When no window is open the cycle does
  not wait for one: it **takes the next issue** from Jira and starts its review, which writes to Jira. The first live
  run showed this too.
  For a supervised run on one issue, create `logs/jira-worker.stop` as soon as the issue is where you want it, and
  expect a review of the next issue that has already started to finish and write to Jira first (see Stop). No option
  keeps a cycle to one issue or to the proof alone (residual risk 28).
- **Preview:** `--dry-run` makes the same searches the worker makes (Bugs, then Tasks, then every other type, each only
  when the one before had nothing to take), lists what each returned, and for the first issue the worker would take reads
  its description and prints what the review would add (checklist names only, never the Jira text). It runs only the read-only pick and read-back stages and writes nothing to Jira, git, GitHub, the
  engine or docker, and no file under the engine checkout (its Claude runs start in an empty folder it makes in the
  system temp folder and removes again). It takes no lock, so it can run beside a running worker. When Jira refuses a
  search it prints what Jira said and ends with exit code 1. "Writes nothing" is true of `--dry-run` only: every other
  cycle that takes an issue writes to Jira from its first step, the review, on.
- **One worker at a time.** The worker takes the lock `logs/jira-worker.state.json.lock` (its pid, start time and a
  heartbeat) before it touches anything. It rewrites the heartbeat (at most every 30 seconds) before and after every Claude
  run and every git, gh, test, docker or queue command, and before every sleep of every wait, so its longest gap is one
  Claude run (at most 45 minutes) or one command (at most 30 minutes). A second worker refuses with exit code 2 while the
  first one's pid lives and its heartbeat is less than **3 hours** old, however long ago it started: a wide margin over
  that gap. A lock whose pid is gone, or whose heartbeat is older than 3 hours (a worker stuck far past every limit, or the
  pid reused by another program), is taken over. A running worker that finds its lock gone or holding another worker's lock
  stops after the current step with exit code 1 and says so; a heartbeat that merely could not be written (a file briefly
  busy) is a warning and is tried again. Two workers would undo each other (one's start-up unpause could release engine
  workers the other paused mid-seed).
- At start-up the worker warns when `logs/pr-merger/poll.log` was not written in the last 10 minutes (the PR merge agent
  may not be running, so this repository's PRs would wait and park), when the engine does not answer `/health`, and when
  `JIRA_WORKER_ACCOUNT_ID` is not set. None of them stops it.
- **Forget an issue:** `--forget KAN-123` (with the worker stopped; it takes the same lock and refuses with exit code 2
  while a worker runs) removes that issue's saved progress and its skip entry, and leaves every other issue as it was. It
  prints what it removed: the stage, the branch, each pull request (close an open one by hand if it is not wanted) and each
  worktree (remove it by hand with `git worktree remove` if it is still there). It writes nothing to Jira. Exit code 1 when
  nothing was recorded for the key. It takes one key and cannot be combined with `--status`, `--dry-run`, `--once` or
  `--retry` (refused, exit code 2).
- **Try a parked issue again:** `--retry KAN-123` (with the worker stopped; the same lock, exit code 2 while a worker
  runs) puts a parked issue back at the stage it was parked at, with both attempt counts at zero, and keeps its branch,
  its pull requests and its results. Use it when the cause of the park is gone and the work so far is still good: an
  issue parked before any code was written gets a fresh review; one parked while implementing gets a new implement round
  on its branch; one parked in the merge wait waits again from now (a pull request merged in the meantime is seen at the
  first look, and a check that still fails on it is taken up again as the issue's work); one parked in its proof gets
  three new proof attempts, and its reruns queue every case afresh: no engine run from before the park is waited for
  or read again (an issue parked at the closing check keeps the results it has, see residual risk 21). It changes the
  saved progress only and writes
  nothing to Jira. **Remove `worker-parked` (or `needs-owner`) from the issue in Jira first:** the worker never removes
  `worker-parked` itself. When the worker next runs it makes the issue's worktrees again (on the branches it already
  has), posts one comment that it carries on, and goes on from there. If a park label is still on the issue then, the
  issue is parked again at once with that reason and no attempt is counted: remove the label and run `--retry` again.
  Refused with exit code 1 and nothing changed: an issue that is not parked, a key with nothing recorded, and an issue
  parked before this option existed (the stage it stood at was not recorded; use `--forget`). An issue whose pull request
  was closed without being merged is parked again with that reason: use `--forget` to start it over. One key at a time;
  not together with `--status`, `--dry-run`, `--once` or `--forget` (exit code 2).
- **When the worker stops itself (exit code 1).** Three things make it stop, each with the reason printed and written to
  the log: three Claude runs in a row that say nothing (see "Bounded" below); a rebuild whose command failed or that
  left the local Sand Bench not working (see "The proof window"); and five environment faults in a row. `--status`
  shows the last two, with the time. `.tmp/start-loop.sh` does not start the worker again. Read the reason, put right
  what it names, then start the worker: nothing was counted against an issue, so every issue carries on where it stood.

| Option | Default | Meaning |
| --- | --- | --- |
| `--idle-min N` | 20 | Minutes to sleep when there is nothing to do (1 to 1440). An idle worker spends no Claude runs while it sleeps. |
| `--merge-wait-min N` | 45 | Minutes to wait for every PR of an issue to be merged before parking it (1 to 10080). Counted again from each fix the worker pushes to a PR whose check failed. |
| `--min-idle-workers N` | 5 | A new issue is taken only while the engine has at least N idle workers (0 to 1000). |
| `--max-queued N` | 20 | ...and at most N runs queued (0 to 100000). |
| `--run-ceiling N` | 20 | Claude runs per rolling hour (1 to 200). At the ceiling the worker waits; it does not fail anything. |
| `--proof-gap-min N` | 180 | Minutes between two rebuilds of the local Sand Bench (0 to 10080; 0: whenever the queue is quiet). |
| `--state-file PATH` | `logs/jira-worker.state.json` | Saved progress per issue; a restart resumes from it. |
| `--stop-file PATH` | `logs/jira-worker.stop` | See Stop. |
| `--forget KAN-N` | | See Forget an issue. |
| `--retry KAN-N` | | See Try a parked issue again. |
| `--engine-root PATH` | the checkout the code is in | The engine checkout (logs, state, `.env`, catalogue). Either slash. |
| `--sand-bench-real PATH` | `sand-bench-enterprise` beside the engine | The real Sand Bench checkout (its repository makes the issue worktrees). |
| `--sand-bench-clean PATH` | `sbe-local-stack` beside the engine | The clean Sand Bench worktree the local stack is rebuilt from. |

Numbers must be plain whole numbers in range; anything else is refused before the worker starts (exit code 2). Exit codes:
0 stopped or finished, 1 stopped by the breaker, the worker stopped itself (a rebuild that failed or left the local Sand
Bench not working, or five environment faults in a row), a start-up failure, a `--once` cycle that failed, a lost lock, `--forget`
with nothing to forget, or a `--retry` that was refused, 2 refused (bad option or combination, another worker running, a checkout missing or
confused with another, or `TEST_ENGINE_API` pointing at the other stack's ports), 130 a second Ctrl+C. Environment: `TEST_ENGINE_API` (default `http://127.0.0.1:8797`),
`JIRA_WORKER_ACCOUNT_ID`, `SEED_TOKEN` (sent with the engine seed when the engine has one), `CLAUDE_BIN` (optional; the
claude binary is otherwise found again on every run by `apps/fixer-agent/src/claude-bin.ts`).

## Issues waiting for you

Save this filter in Jira:

```
project = KAN AND labels in (needs-owner, worker-parked) AND statusCategory != Done
```

`needs-owner`: read the worker's comment; it asks a
question or says why it will not do the work. `worker-parked`: the worker gave up after three attempts or a bounded wait
(a pull request that was closed or not merged in time, a record too long to post); its last comment gives the reason,
and so does `--status`. When the cause is put right, see "Try a parked issue again".

## The labels

| Label | Set by | Meaning |
| --- | --- | --- |
| `worker-reviewed` | worker | The review ran; any parts it added are below the original description. |
| `jira-worker` | worker | The worker claimed the issue (In Progress) and is working on it. |
| `needs-go-ahead` | earlier versions | Left by the worker before 2026-12-28 on an issue it planned. No longer added and no longer waited for: the issue is built. |
| `worker-go` | **you** (no longer needed) | Was the go-ahead for a planned issue; the worker no longer waits for it. The worker never adds it: the code refuses to ask a run for it, and a run that adds it anyway is rejected by the code. |
| `needs-owner` | worker | Only you can settle it (a question, cannot reproduce, duplicate, works as designed, not code work, the description is still missing named parts after two reviews, the description may have changed under the review, or the issue was already Done before the worker's closing check ran). The worker leaves it alone. |
| `worker-parked` | worker | The worker gave up after 3 attempts or a bounded wait; the reason is in the last comment and in `--status`. |
| `worker-done` | worker | The closing check passed and the worker moved the issue to Done. |

**To let the worker take a parked or `needs-owner` issue again:** answer the question in the issue, remove the label in
Jira, then, with the worker stopped, run one of two commands. `--retry KAN-123` carries on from where the issue was
parked, with fresh attempts, and keeps its branch and pull requests: the one to use when code is already written or
merged. `--forget KAN-123` drops everything the worker saved, so the issue starts again from the review: the one to use
when the work so far is not wanted. Removing the label alone is not enough: the worker never takes again an issue its
saved progress already holds.

## What each comment means

All start with `Jira worker:` and appear under your account.

- **The review comment:** which parts were added to the description and which of them are verified (from the code, the
  issue's comments, engine results) or inferred. The additions are under the heading "Added by Jira worker, <date>".
- **"plan for KAN-…"** with the plan (earlier versions only): it waited for `worker-go`; the worker now builds it.
- **"started on branch …"**: claimed, In Progress; the branch is `fix/kan-<n>-<slug>` in Sand Bench and
  `claude/jira-kan-<n>-<slug>` in this repository.
- **"attempt N of 3 … did not succeed"** with what went wrong: the worker will try again (the issue stays In Progress).
  After the merge it reads **"proof attempt N of 3"**: the proof has three attempts of its own, whatever was used before.
  One that says "a check failed on the worker's own pull request" names the pull request and the failed checks: the
  next round puts it right on that same pull request.
- **"the owner asked the worker to try … again (--retry)"**: the first comment after a `--retry`, with the step it
  carries on from.
- **"the worker has stopped working on … and labelled it …"** with the reason: parked or `needs-owner`. One whose
  reason says that a pull request "was merged while a round of the worker was still running" also says what to do by
  hand before `--retry`; see "A pull request that was merged meanwhile" under "The safety model".
- **The closing record:** problem or request, root cause or design, what changed and the files, every test with its
  status and how it was run, each PR with its link and merge commit, and what it was verified on. The code builds this text
  from facts; the model only posts it.
  - **What was done** stands under "Root cause or design": the plan the review wrote, whole, up to 4,000 characters (a
    longer one ends with "…"), and nothing else. However long the record gets, the plan is never shortened to make room.
  - **Notes** come last, in a section of their own, only when there are any: the follow-up pull request that releases
    known-defect lines, what the linked cases did, and case keys the work reported but did not add.
  - **"Verified on" names the build only when a case ran on it:** a new case or a case waiting on the issue in the gated
    run (passed or failed; the Tests section says which), or a linked case that passed. Otherwise it says exactly "Not
    run on the deployed build: unit tests ran on the branch before the merge" and names no commit, also when the local
    Sand Bench was rebuilt.
  - **A case that ran says where it ran.** In the Tests section a catalogue case reads "run with: an engine run on the
    local Sand Bench", "run with: an engine run on the local Test Engine" or "run with: an engine run on the staging
    copy of the Test Engine", by the application and the environment its run was queued on (see "Each case is run on
    an environment the worker may use for its application" under "The proof window"). "Verified on" names each engine
    run the same way ("engine run <id> on the staging copy of the Test Engine"), one entry per run. A run saved by
    the code before the worker asked for the application is named "engine run <id>" alone. "Verified on" is one line
    of at most 200 characters, as before: with two runs and a rebuilt Sand Bench, or with three runs, the end of the
    line can be cut off, and the Tests section still says where each case ran.
  - The closing check refuses a record that does not say what was done: the words "Not written down by the work" (what
    the code writes when no plan was saved) or fewer than 20 visible characters under "Root cause or design". So the
    review must write a plan of at least 20 visible characters before any work starts; a review result without one is a
    failed attempt of the review. Only a review that found no code work, or one that asks you a question, needs none.
- **"the closing check passed … moving this issue to Done"**: the last comment, with `worker-done`.

## The proof window and the rebuild lock

A merged issue is not closed at once. It waits for a proof window: `--proof-gap-min` minutes since the last rebuild ended
(counted from the end, also of a failed one) and a quiet engine queue. Quiet means no execution other than the worker's own
is queued, preparing or running: one count in the engine database (`docker exec gavriq-test-engine-sit-console-db-1 psql`,
the way `scripts/fix-case-loop.mjs` reads it); a query that fails counts as not quiet. Then one pass, for every merged issue
together: the clean Sand Bench worktree `D:\smchandrupatla\sbe-local-stack` is brought to Sand Bench `origin/main`, only `api`
and `web` are rebuilt (`docker compose -p sand-bench-enterprise … up -d --build --no-deps`, ports 28787 and 28080 from the
engine's `.env`), the worker waits until the api and the web answer, and the database migration runs after an api rebuild.
New catalogue cases are then rolled into the engine:
the engine's own catalogue files are saved and the imports of the new files checked, the engine workers are paused, the
files copied, the engine restarted and seeded (retried on deadlocks), and the workers unpaused whatever happened. Then the
cases are rerun, each on an environment the worker may use for the application it belongs to (the local one; for a case
of the engine that names it, the staging copy of the engine), and the closing check runs.

- Rebuilds are serialised by the lock `logs/jira-worker.deploy.lock`. A lock older than **150 minutes** is stale and taken
  over; a live rebuild refreshes it after each long step. The end time of the last rebuild is in
  `logs/jira-worker.deploy.last`; it is written for every attempt that had something to rebuild, also one refused before
  anything was built, so a refused rebuild is not tried again before the proof gap has passed.
- **A rebuild that fails, or leaves the local Sand Bench not working, is taken back, and the worker stops.** Before the build the
  image each service runs now is tagged `sand-bench-enterprise-api:jira-worker-previous` (and `-web`); a service with no
  running container, or an image docker cannot name, means nothing is built. After the build the worker asks the api
  (`/health` on 28787, which must answer with success) and the web (`/` on 28080, any answer that is not a server error),
  every 5 seconds for up to 10 minutes. When they do not answer in that time, or the migration fails, the tagged images
  are put back under the names compose uses, the services are started from them without a build
  (`up -d --no-deps --no-build --force-recreate`), and the stack is waited for again. Then the worker stops (exit code 1).
  A rebuild command that itself fails (`docker compose up -d --build`: a build error, docker stopping part-way, or the
  30 minutes one command may take) is taken back the same way, and at once. The worker does not ask the stack first:
  the command may have replaced one container and not the other, so a stack that answers proves nothing. It runs no
  migration, and it starts the services again from the earlier images even when the build had changed nothing. The
  reason then carries the end of what the command wrote (200 characters; the log line
  `deploy: docker compose up failed: ...` has the last 2,000).
  When it was the 30 minutes, the worker stopped the command and the way back may not hold: the stop reaches the
  `docker` program the worker started, while the compose program behind it and the build inside Docker may go on,
  finish later, and put the new image and container in place again. The reason then says, before anything about the
  earlier images, that the command was stopped after 30 minutes and that its build may still be running and may undo
  the way back; it carries nothing of what the command wrote (the log has it, with a line that says the command was
  stopped). Before bringing anything back by hand or starting the worker again, look at `docker ps` and
  `docker compose -p sand-bench-enterprise ps` (which image each service runs and when its container was made), and in
  Task Manager for a `docker-compose` program that is still running.
  The reason says which of three things is true: the earlier images are back and the stack answers; they are back and it
  still does not answer; or they could not be brought back. No attempt is counted against the issues of that pass, and
  they stay at `merged`. Sand Bench `main` then holds a change that does not run here (after a command that failed: one
  that does not build here, unless it was the machine that could not build, for want of disk space or the network; what
  the command wrote says which). Look at it before starting the worker again, because the next proof window rebuilds
  the same `main`. To bring the earlier image back by hand:
  `docker tag sand-bench-enterprise-api:jira-worker-previous sand-bench-enterprise-api`, then the `up` command above for
  `api` (see `deploy/sandbench-local/README.md` for the compose files). The clean worktree stays at `origin/main`, and a
  migration that ran in part is not undone. Once the rebuild has replaced the container no container uses the earlier
  image, and a space reclaim would delete it. This repository's reclaim (`scripts/ops/docker-reclaim.mjs`, every
  5 minutes) steps aside for as long as the worker holds its rebuild lock, which is from before the build until the
  stack has answered or the earlier images are back. Sand Bench's own copy of the reclaim has no such rule: where it
  runs, the way back can still find the image gone, and the worker then stops saying it could not bring the image back
  (residual risk 19).
- **Trouble that is the machine's is not an issue's failed attempt.** A rebuild that is refused before anything was built
  (a port setting missing from `.env`, the rebuild lock held for 60 minutes, the engine queue not quiet within 45 minutes,
  the clean worktree not brought to `origin/main`, the running image not kept), an engine or a local Sand Bench that does
  not answer when the reruns are due, a roll-in refused because the engine image is behind `main`, a review that
  could not start because the engine reference worktree `gte-jw-reference` could not be made or brought to `origin/main`
  (a stale `index.lock`, a half-made folder; the issue stays at `picked`), and a failed check on the worker's own pull
  request while the checks of `main` are red too (the issue stays at `pr-open`; see "A failed check on the worker's own
  pull request" under "The safety model") are environment
  faults. Nothing is counted against an issue and nothing is posted on it. The worker does nothing at all for 5 minutes,
  then takes the same step again; each further fault in a row doubles the wait (10, 20, 40 minutes, at most 60), and the
  **fifth fault in a row stops the worker** with the last reason. The wait is saved, so a restart does not shorten it.
  The count starts again when a rebuild works or an issue's reruns get through; it is one count for all these faults,
  and a review that works again does not end it. A rebuild command that itself fails (`docker
  compose up --build`) is not an environment fault either: it is taken back and stops the worker at once (see above),
  and it costs no attempt. The machine here is what every issue needs. The staging copy of the Test Engine is not
  that: only an issue with a case that names it needs it. A staging copy that is not up, or does not answer, is
  therefore the failed attempt of that issue and never an environment fault: the worker does not wait for it and does
  not stop for it, and the other issues go on (see "When the staging copy does not answer" below).
- **Before anything is rerun the worker asks whether the engine and the local Sand Bench answer** (the engine's
  `/health`, the local api's `/health` and the local web's `/`; what does not answer is named in the log). It asks once
  per issue, before the roll-in or the run, and again when a case comes back with no result or when the engine could
  not say which application a case belongs to. An issue with nothing to roll in or rerun is not held up by it. The
  check does not look at which application the cases belong to: an issue whose cases are all the engine's own waits
  too while the local Sand Bench does not answer. The staging copy of the Test Engine is not part of this check: it
  is asked on its own, and only for an issue with a run meant for it. A no from it is that issue's failed attempt,
  not an environment fault (see "When the staging copy does not answer" below).
- **Each case is run on an environment the worker may use for its application.** A run in the engine is for one
  application and one environment, and the engine refuses a run when none of the named cases belongs to that pair
  (HTTP 422, "No runnable cases match this application, environment and scope"). So before it queues anything the
  worker asks the engine about every case, in one request per case (`GET /api/v1/test-cases/<case key>`): which
  application the case belongs to (the field `data.application.key`) and which environment the case names for itself
  (the field `data.environment`, the Environment field of the case; absent, null, empty or not a text means the case
  names none). Where the case runs then comes from one table (`LOCAL_STACKS` in `apps/jira-worker/src/engine.ts`).
  It has one row for each environment the worker may use, and the first row of an application is its default:

  | application | environment | what the record calls it | used for |
  | --- | --- | --- | --- |
  | `sand-bench` | `sand-bench-local` | the local Sand Bench | every Sand Bench case (the default, and the only row) |
  | `gavriq-test-engine` | `engine-local` | the local Test Engine | a case of the engine (the default) |
  | `gavriq-test-engine` | `engine-staging` | the staging copy of the Test Engine | a case of the engine that names `engine-staging` |

  - **A case that names nothing, or names the default, runs on the default of its application.**
  - **A case that names an environment the table does not have for its application also runs on the default.** No
    case is ever run on an environment outside the table, whatever it names, and whether or not the engine lists
    that environment. The hosted Sand Bench (`sand-bench-render`) is in no row, so nothing is ever queued on it.
    The Sand Bench cases that name `sand-bench-staging` keep running on `sand-bench-local`, as before. A name is
    compared as it is written, capitals included.
  - **A case that names another row of its application runs there, and only when the engine lists that environment
    as active and does not have its stack as anything but up.** Today that is one row: a case of the engine that
    names `engine-staging`. For such a case the worker reads the engine's list of environments
    (`GET /api/v1/environments`). Of each entry it reads the `key`, the `status`, the `base_url` and one text of its
    settings, `config.deployment.state`: where the engine has a stack it looks after itself (`up`, `down`,
    `deploying`, `tearing_down`, `failed` or `unknown`). It reads nothing else of the settings, and of a list it
    could read it repeats only the staging copy's status, that state and its address in a comment or the log (the
    texts below): the entries hold the settings of every environment. The list is read once for one sorting of
    cases, however many of them name the staging copy, and not at all when none does.
  - **When the staging copy is not there, or not up, the case is not run on the local engine in its place.** The
    proof attempt fails, nothing is queued in that attempt (also not for the cases of the same issue that have a
    place), and the comment says which of four things is wrong:
    - "the case <key> names the environment engine-staging (the staging copy of the Test Engine), and the engine
      does not list that environment, so the case was not run. The worker does not deploy it; a person does, with:
      node deploy/engine-staging/deploy.mjs deploy";
    - "…, and the engine lists that environment with the status "retired", not "active", so the case was not run"
      (with whatever status the engine gives);
    - "…, and the engine has that environment as "down", not "up", so the case was not run. The worker does not
      deploy it; a person does, with: node deploy/engine-staging/deploy.mjs deploy" (with whatever state the engine
      gives: a stack it has taken down, is taking down, is deploying, could not deploy or has lost track of). The
      entry keeps the status `active` all the while, so the status alone does not say that a case can run there.
      An entry that names no state is not a failure by itself; whether the staging copy answers is then asked as
      below. The staging copy's health is not asked when the engine has it as not up, and nothing is queued: as the
      engine's code reads, a run asked for on such a stack would be refused, or would make the engine deploy the
      stack by itself (residual risk 29);
    - "…, and whether the engine has that environment could not be told, so the case was not run: the engine's list
      of environments could not be read: …" (with what the request said, or the HTTP status and the first 200
      characters of an error answer, as for the other requests to the engine).

    The issue stays at `deployed`, a later cycle asks again, and the third failed attempt parks it, as for any other
    case that cannot be placed (below), and with the same exception: when the engine or the local Sand Bench does
    not answer its health check right after the failed question, it is an environment fault and no attempt is
    counted. These attempts are never an environment fault because of the staging copy itself, and no wait lies
    between them: see "When the staging copy does not answer" for what a person does.
  - **The staging copy is deployed and registered by a person, never by the worker.**
    `deploy/engine-staging/deploy.mjs` builds it from a commit, starts it, puts the self-test fixtures into it and
    registers it with this engine as the environment `engine-staging` (`node deploy/engine-staging/deploy.mjs deploy`;
    `deploy/engine-staging/README.md` describes it: compose project `gavriq-test-engine-staging`, port 18797, no
    worker of its own). The worker runs no command of that script, starts and stops no container of that stack, and
    changes nothing in the engine's list of environments. It reads the list, asks the staging copy's health address,
    and queues runs on `engine-staging` in this engine like any other run.
  - **When the staging copy does not answer.** An entry of the list has an address (`base_url`), and the worker asks
    `<address>/health` there for every run meant for the staging copy: before anything is queued, and again when a
    case of that run comes back with no result. A staging copy that does not answer is the failed attempt of the
    issue that needs it, and never an environment fault. It is down for the issues whose cases name it and for no
    other, and as the engine's code reads, the engine takes its stack down by itself when nothing has used it for
    some hours (residual risk 29): a wait or a stop for it would hold back every issue that needs no staging copy.
    - Before the queue: when it does not answer, nothing is queued for the issue (also not its runs on the other
      environments), and the proof attempt fails with "the staging copy of the Test Engine (environment
      engine-staging, asked at http://127.0.0.1:18797/health) did not answer its health check, so nothing was
      queued for KAN-<n>. The worker does not start it; a person does, with: node deploy/engine-staging/deploy.mjs
      deploy" (the address is the one the engine's list gives). This check is the worker's own caution: a run
      queued on a staging copy that is down would only fail or lose its cases for a reason that is not theirs, and
      a failed case goes to the fixer.
    - After the wait: a case with no result while the staging copy does not answer fails the attempt too ("…
      stopped answering during the run <id> for KAN-<n>, so its cases have no result. The worker does not start
      it; …"). Nothing goes to the fixer in that attempt, and its runs are taken out of the record with it ("A
      failed attempt keeps no run" below), so the next attempt queues every case afresh. When the staging copy
      answers and a case still has no result, that is the issue's failed attempt at the closing check, as on any
      environment.
    - The engine and the local Sand Bench keep their own rule, and after the wait they are asked first: while one
      of them does not answer, a case with no result is an environment fault as before, the runs stay saved, and
      the staging copy is not asked.
    - No wait lies between these attempts. The issue stays at `deployed`, the next cycle tries again, and the
      third failed attempt parks the issue with `worker-parked` and the same text; so an issue whose staging copy
      stays away is parked within three cycles, while the worker goes on with the other issues. The worker never
      deploys or starts the staging copy. What a person does: deploy it again
      (`node deploy/engine-staging/deploy.mjs deploy`), take `worker-parked` off the issue in Jira and, with the
      worker stopped, run `--retry KAN-<n>`; the issue then carries on at `deployed` with three new attempts and
      queues every case afresh.
    - The address is used only when it is a plain `http` or `https` address (no user name, password, query or
      fragment). When the list gives no such address the check cannot tell: nothing is asked, the run is queued,
      and a case with no result costs the attempt as before.
    - What does not answer is also named in the log ("environment check: <address> does not answer /health").

  The cases of one issue can run in up to three places: a case waiting on the issue in the known-defect lists is a
  Sand Bench case, and a case the issue added can be a Sand Bench case or a case of the engine, on either of the
  engine's two rows. One run is queued for each application and environment, in the order they first appear, and
  each is saved as soon as it is queued. They are waited for one after the other, and the results are put together
  as the results of the one run were: a case with no result is never a pass, a case that failed goes to the case-fix
  path on the application and environment it failed on, and a case with no result while the engine or the local Sand
  Bench is down is an environment fault. A case with no result while the run's own staging copy is down is the
  issue's failed attempt (above). The linked cases are sorted and run the same way. An issue whose cases all belong
  to Sand Bench gets the one run it always got.
  - **A case whose application cannot be told is never run on Sand Bench in its place.** A case the engine does not
    know, an answer that names no application, and an application that has no line in the table (any third
    application) fail the proof attempt. The comment names the case and what was missing. Nothing is queued in that
    attempt, also not for the cases whose application is known. The issue stays at `deployed`, a later cycle asks
    again, and the third failed attempt parks the issue. To let the worker run the cases of another application, add
    its line to the table. An engine that could not be asked at all fails the attempt the same way. One exception
    holds for all of these: when the engine or the local Sand Bench does not answer its health check right after
    the failed question, it is an environment fault and no attempt is counted.
  - A linked case that cannot be placed is left "not run" and the log says why: its application cannot be told, or
    it names the staging copy and the engine does not list that as active or has it as not up, or the list cannot
    be read. A linked run the engine refuses leaves its own cases "not run", and so does a linked run meant for a
    staging copy that does not answer its health check: nothing is queued on it, and the log has a line for it.
    None of these holds the close back, counts an attempt or is an environment fault, and the linked cases of the
    other places are still run.
  - **The saved progress.** An issue with one run keeps it as before (`run: {id, keys}`), with the application and
    the environment beside it (`app`, `env`). Only an issue with more than one run (two applications, or the two
    rows of the engine) holds a list of them, and the linked cases' `linkedRun` follows the same rule. A run on the
    staging copy also keeps the address its health is asked at (`url`), so a worker that restarted asks the same
    address after the wait; the list of environments is not read again for a run that is saved. After a stop or a
    crash the restarted worker waits for every run it finds and queues only the cases that no saved run holds:
    nothing is queued twice. A stop or a crash is not a failed attempt. Records of the earlier code are carried on
    from: a run saved with `app` and `env` and no `url` is waited for as it always was (no health of its own is
    asked for it), and one saved with `app` alone is named as the default of that application. A run saved before
    the worker asked for the application has no `app`: it is waited for, not queued again, and taken as a run on
    the local Sand Bench, which is where that code queued every run. When one of its cases failed, the engine is
    asked where that case belongs before the case-fix path is used.
  - **A failed attempt keeps no run.** When the engine refuses the second of two runs, or cannot say where a case
    belongs after a first run was already saved, the attempt fails with the engine's words and the run that was saved
    is taken out of the record with it, as after a closing check that failed. The same holds when the attempt fails
    because the staging copy does not answer, before a run is queued on it or while its cases have no result: every
    run saved for that attempt goes, also those on the other environments. The next attempt queues every case
    afresh and reads no result from before the failure; so does the first attempt after a park and `--retry`. The run
    that had been queued is not stopped: it runs in the engine, and the worker does not read it. An environment fault
    is not a failed attempt: the saved runs stay and are read after the wait.
  - The waits come one after the other. With two or three runs a proof can wait two or three times as long (up to 90
    minutes for each run), and a stop is honoured between two waits, not during one. The case-fix path adds waits of
    its own; "Stop" under "Start, stop, status" counts the whole row.
  - **What was seen live, and what was not.** On 2026-12-24 the first real proof (KAN-2050) failed its first attempt
    at this point. The worker then queued every run on `sand-bench` and `sand-bench-local`; the three cases the issue
    added belong to `gavriq-test-engine`, and the engine answered with the HTTP 422 above. The controller then asked
    the engine about those three cases with `"dry_run": true` (`POST /api/v1/runs`; the engine answers with its plan
    and queues nothing):

    | application | environment | cases the engine would run |
    | --- | --- | --- |
    | `sand-bench` | `sand-bench-local` | 0 (a real run: the HTTP 422) |
    | `gavriq-test-engine` | `engine-local` | 3 |
    | `gavriq-test-engine` | `local-dev` | none: the engine answers "Environment is retired" |

    Seen live the same day, also read-only, by the controller and the reviewer of that change:
    `GET /api/v1/test-cases/<case key>` answers for a key with `data.application.key` and `data.environment`; for
    the three cases these are `gavriq-test-engine` and `engine-staging`. The environments the cases in the engine's
    catalogue named that day: of `gavriq-test-engine`, 225 cases `engine-local` and 74 `engine-staging` (12 of them
    `TE-CHAOS-*`); of `sand-bench`, 7,244 `sand-bench-local` and 2,130 `sand-bench-staging`. At that reading, on
    2026-12-24 and before the deploy described next, the engine listed five environments: `gate-trial` (retired),
    `local-dev` (retired), `sand-bench-render` (active), `sand-bench-local` (active) and `engine-local` (active).
    `engine-staging` was not among them, and `sand-bench-staging` was not registered. An environment has no
    application in the engine, so the rows of the table are a convention the worker follows, not something the
    engine states.

    The controller then deployed the staging copy, on 2026-12-24, with the repository's script. What follows is what
    the deploy itself printed and what the controller's read-only calls answered after it; none of it went through
    the worker.
    - `node deploy/engine-staging/deploy.mjs deploy --ref main` ended with exit code 0 at 09:22Z, for the commit
      `aa6d5bf7f172` and the version `0.3.3-staging`. It reported `ok` for the staging engine's api, ready, console,
      SIT console and catalogue on `http://127.0.0.1:18797`, created the fixtures (the application
      `te-selftest-fixtures`, the environment `te-selftest-target` and the cases `TE-FIX-PASS`, `TE-FIX-SECOND`,
      `TE-FIX-MANUAL`, `TE-FIX-CHAOS`, `TE-FIX-LOAD` and `TE-FIX-ARCHIVED`) and registered `engine-staging` with
      the engine on port 8797. The containers `gavriq-test-engine-staging-test-engine-1` and
      `gavriq-test-engine-staging-sit-console-db-1` were running and healthy.
    - Asked of the staging copy itself: `GET http://127.0.0.1:18797/api/v1/test-cases/TE-FIX-PASS` answered HTTP 200
      (it answers 404 on `engine-local`), and `GET http://127.0.0.1:18797/api/v1/workers` answered `{"data":[]}`,
      which is no worker.
    - `GET /api/v1/environments` on port 8797 then listed `engine-staging` with the status `active`, the type
      `staging` and the address `http://127.0.0.1:18797`. Its `config.deployment` held the ref `main`, the state
      `up`, the commit, the version `0.3.3-staging`, the time of the deploy (`2026-12-24T09:22:17Z`) and the compose
      project `gavriq-test-engine-staging`. Its `config.infra` held the driver `compose`, the script
      `deploy/engine-staging/deploy.mjs`, the default ref `main` and the same compose project: this is a stack the
      engine looks after itself (`apps/api/src/infra.ts`; residual risk 29 says what follows from that).
    - A dry run (`"dry_run": true`, nothing queued) of the three cases of KAN-2050 on `gavriq-test-engine` and
      `engine-staging` answered `total_cases: 3` and `excluded: []`. A dry run of the fixture application on its
      fixture environment, asked of the staging engine, answered `workers_online: 0` and `total_cases: 2`.

    Not seen: any run of an engine case on the staging copy, by the worker or by hand. Read in the code, not in a
    live answer: the script writes the status `active` every time it registers the entry, with the state `up` or
    `down` beside it; the engine itself also writes `deploying`, `tearing_down`, `failed` and `unknown` there; and
    `GET /api/v1/environments` gives every column of every environment. The worker's reading of that list, the
    state included, and its question to `<address>/health` have run against the tests' stand-in for the engine
    only. **No engine case has been run through the worker yet, on either environment**, and these notes know of no
    real run of the three cases on `engine-local` or on the staging copy: whether they pass there is not known
    (residual risk 29).
- Before pausing engine workers the names are written to `logs/jira-worker.deploy.lock.paused`. If the worker dies between
  pause and unpause, the next start (`recoverPaused`, before the first cycle) and the next roll-out unpause them. If that
  unpause fails the worker stops at start-up and says so: unpause them by hand (`docker unpause <names>`) and start again.
- **A roll-in that would break the engine is refused, and one that does break it is undone.** Before anything is paused
  or copied, the catalogue folder the engine container holds is copied out to
  `logs/jira-worker.deploy.lock.catalogue-backup/catalog` (emptied at the start of each roll-in, kept afterwards), and
  every relative import (`./x.js`, `./x`) of the `.ts` files about to be copied is checked: it must name a file the
  container already has or one of the files being copied. If one does not, nothing is paused or copied and the reason
  names the file and the import. The usual cause is an engine image older than `main` (the registry on `main` imports
  case files from pull requests the running engine never got): rebuild the engine image from `main`, then the issue's
  next proof attempt goes through. When the copy, the restart, the wait for the engine or the seed fails after a copy
  began, the saved files are copied back, the engine is restarted and waited for again, and only then are the workers
  released and the reason reported; the reason says whether the engine answers again. If the put-back fails too, the
  reason says the engine may be down and where the saved files are: copy them back by hand
  (`docker cp logs/jira-worker.deploy.lock.catalogue-backup/catalog/. gavriq-test-engine-test-engine-1:/app/apps/api/src/catalog/`)
  and restart the engine.
- The owner said yes on 2026-12-23 to this worker rebuilding the local Sand Bench and rolling cases into this engine
  unattended (Sand Bench's `AGENTS.md` otherwise reserves redeploying the shared stack for the operator's session). It
  applies to the local Sand Bench and this engine only.
- A case that fails after the rebuild goes through the engine's own case-fix path: a run with the engine's auto-fix loop on
  (the host fixer agents must be running for it to patch anything), then, once that loop has ended, a fresh run of the same
  cases with the fixer off. Both runs are queued on the application and environment of the cases they hold, the same
  pair as the run the cases failed in: a case that failed on the staging copy of the Test Engine is sent through the
  case-fix path on the staging copy. Failed cases of two or three runs get a case-fix call each, and one call that
  cannot be made does not hold the others back. That fresh run's result is what counts. **Only a case that ran and failed is sent there.** A
  case that was skipped or came back with no result is never sent to the fixer (it is not a wrong test); it still does
  not count as passed, so the proof fails for that attempt unless the environment was down (see above).

## What it changes outside this repository, and what it never does

It changes:
- **Jira (KAN only, through your account):** comments, the description (additions below the original only), the seven
  labels, and the transitions to In Progress and Done.
- **Sand Bench:** worktrees `D:\smchandrupatla\sbe-wt-kan-<n>` made from the Sand Bench repository off `origin/main` (never
  in the real checkout's working tree; `node_modules` is a junction to it), branches `fix/kan-<n>-…`, pushes of those
  branches and pull requests. Sand Bench's own merge agent merges them.
- **This repository:** worktrees `D:\smchandrupatla\gte-jw-kan-<n>` (`node_modules` is a junction to this checkout's, so
  the catalogue checks can run there; the worker refuses to make the worktree, with the reason, when this checkout has no
  `node_modules`: run `npm ci` here once) and `gte-jw-kan-<n>-known-defects` for a follow-up that
  takes released lines out of `scripts/link-known-defects.mjs`, branches `claude/jira-kan-<n>-…`, pushes and pull requests.
  `scripts/pr-merger/poll.mjs` merges them. **An issue's pull request here may change test cases, tests and documentation
  only** (see "What an engine pull request may change" below). One more worktree, `D:\smchandrupatla\gte-jw-reference`, holds this
  repository at `origin/main` with no branch (detached): the worker makes it when it is missing and brings it to
  `origin/main` before each review. It is the only copy of the engine code a review run may read; nothing is built or
  committed there, and the worker never removes it. When git cannot make it or bring it to `origin/main`, no review is
  started and nothing is counted against the issue: it is an environment fault (see "The proof window"). The log
  line "environment fault N of 5" names the folder, what git said, and what to do by hand (`--status` shows the first
  400 characters of it): remove the lock file git names if no git command is running, or remove the folder and run
  `git worktree prune` in the engine checkout; the worker then makes the folder again. The worker itself removes no
  lock and no folder to repair it.
- **The local Sand Bench stack** (28787/28080, compose project `sand-bench-enterprise`): rebuilt from the clean worktree
  `sbe-local-stack` during a proof window. Two image tags, `sand-bench-enterprise-api:jira-worker-previous` and
  `sand-bench-enterprise-web:jira-worker-previous`, hold what ran before the rebuild that is under way; each rebuild
  moves them, and after a rebuild has ended the space reclaim removes an image no container runs any more.
- **This engine:** runs queued at priority tier 3 with `trigger_source: 'jira-worker'`, each on the application its
  cases belong to and one environment of the worker's table (`sand-bench` on `sand-bench-local`; `gavriq-test-engine`
  on `engine-local`, or on `engine-staging` for a case that names it), after one read per case of its application
  and the environment it names, and one read of the engine's list of environments when a case names the staging
  copy; catalogue files copied into the
  running engine container (after its own copies were saved, see "The proof window"), the engine restarted and seeded, its
  workers paused and unpaused; the triage of a case that waited on a fixed issue cleared.
- **The staging copy of the Test Engine** (compose project `gavriq-test-engine-staging`, port 18797), through runs
  only: the worker asks its `/health` and queues runs on `engine-staging` in this engine. The cases of such a run
  then act on the staging copy (`deploy/engine-staging/README.md`: some of them queue, claim and report there as a
  worker would). The worker itself sends the staging copy nothing but the health question.

It never:
- merges anything, force-pushes, or uses `--admin` or `--auto`;
- deploys, starts, stops or registers the staging copy of the Test Engine, or changes the engine's list of
  environments: a person runs `deploy/engine-staging/deploy.mjs` (what the engine itself may do with that stack when
  a run is asked for is in residual risk 29);
- queues a run on an environment outside its table, whatever a case names: nothing is ever queued on the hosted Sand
  Bench (`sand-bench-render`);
- closes, reopens, edits, labels or comments on a pull request, its own included: it opens one, reads its state and its
  checks, and pushes the commits of a later round to its branch. The labels of the merge agents (`needs-operator`,
  `hold`, `wip`, `do-not-merge`) are a person's to put on and to take off;
- works in or edits the real Sand Bench checkout `D:\smchandrupatla\sand-bench-enterprise` (only its repository is asked to
  fetch and to make or remove worktrees);
- touches the `gavriq-sfs-platform` stack (ports 8787, 8080, 5432) or rebuilds anything but `api` and `web`;
- syncs the SIT mirror or registers SIT cases (SIT tests it adds in Sand Bench are recorded `deferred`);
- creates Jira issues, edits anyone's comments, or works on another project;
- weakens or deletes a test to get green (a change that deletes a test file fails the checks before the PR);
- opens an issue's pull request in this repository that touches anything but test cases, tests and documentation: not its
  own code or tests, not `scripts/`, `.github/`, `CLAUDE.md`, `package.json`, lock files, `.env` files, `deploy/`, docker
  files or engine code.

## The safety model

- **Facts, not words.** Whether an issue may close is decided by code from git (changed files, merge commits on `main`),
  GitHub (PR states) and the engine (case results), never from what a model run or the Jira issue says. A model's file list
  and test statuses are dropped; the worker reads the changed files from git and runs the tests itself.
- **The code writes the record.** The closing record and the PR text are built by the code from those facts; the model only
  posts them. Free text in a PR is neutralised so it cannot close or mention other issues.
- **Jira text is data.** Prompts say so, and each stage has a fixed tool allow-list and deny-list in code
  (`apps/jira-worker/src/claude-run.ts`). Label changes are checked by code against the labels before the run. Only the
  claim run (to In Progress) and the close run (to Done) hold a tool that changes the status; the close run starts only
  after the closing check has passed.
- **No `.env` value in a failure comment.** The reason of a failed attempt or of a park often quotes what a command or a
  run printed. Before it is posted to Jira or saved in the state file, every value of the engine's `.env` of 6 characters
  or more, and the seed token, is replaced by `***`: the rule the log uses. A value that is an ordinary word (for example
  `production`) is replaced wherever it stands, so a reason can show `***` in the middle of a sentence. The plan comment
  and the closing record are not masked: they come from the review's plan and from facts (file names, test names), not
  from what a command printed.
- **What an engine pull request may change.** `scripts/pr-merger/poll.mjs` merges this repository's clean pull requests
  without a person, so the code, not the model, decides what the worker's pull request here may hold. One list for every
  kind of work (`engineFileRefusal` in `apps/jira-worker/src/repos.ts`): case files directly inside
  `apps/api/src/catalog/` (`.ts` or `.json`; the registry `sandbench-catalog.ts` and the baselines included), tests under
  `tests/`, documentation under `docs/` (not `docs/api/`) and `.md` files. Never, whatever else would let the path
  through: `apps/jira-worker/`, `tests/jira-worker-*`, `scripts/`, `.github/` and every other folder or file whose name
  starts with a dot (`.env` files, `.agents/`, `.claude/`), `CLAUDE.md`, `AGENTS.md`, `package.json`, lock files,
  `deploy/`, docker files (any name starting with `docker`), and engine code under `apps/api/src/` outside the catalogue
  folder. The shared modules in the catalogue folder are not case files either: `types.ts`, `plain-language.ts`,
  `engine-case-kit.ts`, `literal-check.ts`, `patient-timeouts.ts`, `quality-score.ts`, `sandbench-cleanup.ts`,
  `sandbench-identity.ts`, `sandbench-require-sign-in.ts`, `stability.ts`, `user-edits.ts`, `user-pool.ts` (a new shared
  module there must be added to that list; `tests/jira-worker-repos.test.ts` fails until it is). The changed files are
  read from git after each implement round: one file outside the list fails the round before the diff review, the Jira
  comment names the files, the next round is told to undo them, and it counts as an attempt (three park the issue). The
  branch is read once more right before every push (the first, and the push of each later round to a pull request that
  exists), because the checks in between run code the implement run wrote.
  The follow-up pull request that takes released lines out of `scripts/link-known-defects.mjs` is built by the code
  itself, not by a model run, and is not under this list. The engine run's prompt states the same list.
- **A type check before any pull request.** The first live run opened a pull request whose new test did not compile;
  the repository's CI refused it and a person had to correct it. So the checks before a pull request now type-check
  each worktree the change is in, beside the unit tests and the catalogue checks:
  `node node_modules/typescript/bin/tsc --noEmit --pretty false`. That is the check each repository's own `typecheck`
  script makes (`tsc --noEmit`), started with `node` because the worker runs its commands without a shell. The command
  stands once, in `TYPE_CHECK` in `apps/jira-worker/src/repos.ts`; a repository entered there as having no type check
  is skipped with the log line "no type check is configured in …", and no command is made up for it. The check has
  10 minutes. **An error counts only when it is in a file the change touches:** the files git shows as changed or added
  on the branch, not the ones the change deletes. The round then fails before any pull request is opened: the Jira
  comment and the next implement round get the number of errors and the first 20 error lines (each cut at 300
  characters, `.env` values replaced by `***`), and it is one of the three attempts. Errors in files the change does
  not touch were there before it: the log says how many ("shows N errors in files the change does not touch") and
  nothing fails. A type check that could not be read fails the round too, with "the type check of … could not be
  run": no compiler in the worktree, a check stopped at its time limit, or an error with no line of the form
  `path(line,col): error TSnnnn: …`. It never passes unread. The implement prompt also asks the run to make the type
  check itself before it finishes; the gate is what enforces it. See residual risk 26 for what this does not catch.
- **A failed check on the worker's own pull request is the issue's work.** At the first live run the check of the
  worker's pull request failed and nothing in the worker looked at checks: the issue would have waited its 45 minutes
  and parked, and a person put the pull request right. Now every look at an open pull request during the merge wait
  (one every 5 minutes) also reads the commit its branch stands at and the checks of that commit that failed: the ones
  GitHub reports as FAILURE, TIMED_OUT, CANCELLED, ACTION_REQUIRED or STARTUP_FAILURE, the set
  `scripts/pr-merger/poll.mjs` counts as failing. A check still under way is not a failed one, and a pull request that
  was merged all the same counts as merged.
  - **`main` is looked at first.** `gh run list --branch main --workflow <the failed check's workflow> --status
    completed --limit 1` in the pull request's repository: when the newest completed run of that workflow on `main`
    failed, timed out or could not start, the failed check is `main`'s trouble and not the change's. When that is so for
    every failed check, the pull request is not at fault and it is an environment fault ("the checks of main are red
    too, so <pull request> cannot merge; fix main first"): no attempt, no comment on the issue, the usual wait
    (5 minutes, doubled up to 60) and the same look again after it; the fifth in a row stops the worker (see "The
    proof window"). The issue is not parked at the end of the merge wait meanwhile. When `main` cannot be read, nothing
    is decided and the next look asks again (the merge wait goes on, and its end still parks the issue).
  - **Otherwise the issue goes back to the implement step, as one failed attempt** (the third parks it, as with every
    other failure). The Jira comment names the pull request and the failed checks (the first ten of a pull request;
    the rest are counted). The next implement round is told the checks and what the failed job wrote, up to the end
    of the step that failed (`gh run view <id> --log-failed`, read once for each pull request). Not the end of the
    log: in the one real log read (the failed `smoke` check of pull request #200) the job went on writing after the
    step that failed, its clean-up and the log of a database it had started, 78 lines which say nothing about the
    failure. So the log is cut after the first line that starts with `##[error]Process completed with exit code …`,
    the line with which the failed step ended in that log; the job, step and timestamp at the start of every line,
    and the `##[error]` marker where it starts a line, are taken out; and the last 3,000 characters of that are kept
    (two pull requests that failed at the same look share the 3,000 characters). The same words further along in a
    line, as when a failing test prints what it expected, end nothing and stay as they were printed. `.env`
    values are replaced by `***` in the whole log before anything is dropped or cut. The notes say where the text
    ends: "The log up to the first failed step", or "The log up to its last error line" when no line ends a step,
    or "The end of what the failed job wrote" when the log has no error line at all and its end is all there is to
    show. When the log cannot be read, the round is told that it is not known, and goes on. Residual risk 27 says
    what this does not show. The commit is remembered for each pull request, so the same
    failure is never counted twice, also across a restart; `--retry` forgets it. When the plan and what a round must
    change are longer together than an implement prompt shows (8,000 characters), the plan is shortened for that
    round, to no less than 2,000 characters, so that the end of the notes is not what is cut off. The notes of a
    failed check are made to fit that way; other notes of more than about 5,900 characters (twenty long type errors and
    more beside them) are still cut at their end.
  - **The fix goes to the pull request that exists.** Before the round the branch is brought up to what GitHub has
    (`git pull --ff-only origin <branch>`: the merge agent may have merged `main` into it there), and `main` is
    fetched in that worktree right after it (`git fetch origin main`). The pull fetches the one branch only. Without
    the fetch the branch would be compared with a `main` as old as the last fetch of it in that repository, and
    every file `main` changed since then would be listed as the issue's change: in this repository, where the worker
    may change only test cases, tests and documentation, the round would be refused for files that are `main`'s and
    the next round told to undo them. The round then runs like any other: implement, the review of the diff, the
    checks before a pull request (the type check among them) and, for an engine branch, the look at what it may
    change. Then one plain `git push -u origin <branch>`: no second pull request and never a forced push. A push
    GitHub refuses, a branch that cannot be brought up by fast-forward, or a `main` that cannot be fetched, is a
    failed attempt. **The merge wait (45 minutes) starts again at that push.** In an issue with two pull requests,
    one that is merged already is left as it is. While both are open, the round runs in both repositories and both
    branches are pushed, also the one whose checks had passed: when the round committed something there, the checks
    of that pull request start again too.
  - **A pull request that was merged meanwhile gets no further round, and a round it overtook is taken out of the
    record.** A pull request can be merged while the worker is still at work on its failed check: a person can merge
    it whatever its checks say, or correct it by hand so that the merge agent merges it (on the first live run a
    person corrected #200 on its branch). The implement step first reads each open pull request of the issue: one
    that is merged is recorded as merged, and no round is made in its repository. One that is merged while a round
    runs is found at that round's push, or at the next look when the round failed its own checks: nothing is pushed,
    and the files, tests and cases that round put into the issue's record are taken out again. The record then holds
    what the worker last pushed (it notes that when it opens the pull request and at every push), and that is on
    `main`. No attempt is counted and nothing is parked; the log says "was merged while a round of the worker ran".
    The commits of that round are not thrown away: they stay on the issue's local branch. For Sand Bench that changes
    nothing more, because the proof builds `main` in the clean worktree. In this repository the proof fast-forwards
    the issue's worktree to `main` before it rolls new cases in, and git refuses that while commits stand there
    that `main` does not have. The worker resets, deletes and forces nothing. It parks the issue at once with
    `worker-parked` (no proof attempt is spent, because none could succeed), and the comment says what happened and
    what to do: with the worker stopped, rename the branch in this repository's checkout (`git branch -m <branch>
    <branch>-not-pushed`, which keeps the commits), take `worker-parked` off, and run `--retry`. The worktree is then
    made again from `main` and the proof starts over. Residual risk 27 says what this does not cover.
  - **The labels on a pull request are a person's.** The worker never puts one on or takes one off, the merge agents'
    `needs-operator`, `hold`, `wip` and `do-not-merge` included, and it never closes or merges a pull request. One that
    carries such a label and has no failed check waits as before and parks at the end of the merge wait. In this
    repository that means a person usually still has to take `needs-operator` off after the worker's fix: see
    residual risk 27, which also lists what else this does not cover.
- **What a Jira run can read on this machine.** Every run that talks to Jira (pick, review, claim, note, record,
  read-back, close) starts in the empty folder `logs/jira-worker.scratch`, not in a checkout; the worker refuses to start
  when that folder holds anything. Six of them (all but the review) are refused every local tool: reading, searching and
  listing files, the shell (Bash and PowerShell), writing files, notebooks and the web. The review has to read code, so it
  alone keeps the three read-only file tools (Read, Grep, Glob), and only for two folders, both copies of `origin/main`:
  the clean Sand Bench worktree `sbe-local-stack` and the engine reference worktree `gte-jw-reference`. It is never given
  the live engine checkout (which holds `.env` and `logs/`), and it is refused `.env*` files, `logs/` folders, `*.pem`
  files and `.git/` folders wherever they are. These limits are permission rules of Claude Code itself; see residual
  risk 17 for what that means.
- **Bounded.** Three attempts per issue for the work up to the merge and three more for the proof after it, then
  `worker-parked`. A PR that is not merged within `--merge-wait-min`, or is closed, parks the issue; the worker never
  reopens or merges it. A check that failed on it is taken up before that, as one of the three attempts, and the wait
  is counted again from the push of the fix (see "A failed check on the worker's own pull request"). At most
  `--run-ceiling` Claude runs an hour. A Claude run that fails and says nothing is not the
  issue's failed attempt: the worker waits 5 minutes and takes the same step again. **Three such runs in a row stop the
  whole worker** (exit code 1, the reason printed): that pattern means Claude itself is not working (a stale binary path,
  a logged-out connector, a usage limit). Timeouts and refused runs do not count toward that stop; a run cut off at its
  time limit still costs the issue an attempt. Check `echo "Reply with exactly the word ok" | claude -p` by hand, then
  start again. Environment faults are bounded too: five in a row stop the worker (see "The proof window").
- **Spend.** Each Claude run has a cap (`claude -p --max-budget-usd`): $1 for pick, read-back, claim, note, record and
  close, $5 for review, $3 for the diff review, $15 for implement. A run that reaches its cap ends without a result. When
  it says so, that is the issue's failed attempt. When it prints nothing it is taken for a Claude outage: no attempt is
  counted, the same step is run again after 5 minutes (at the same cap), and three such runs in a row stop the worker. The
  worst case is about $15 × `--run-ceiling` (20) = $300 an hour if every run were an implement run at its cap.
- **Resumable.** Progress is saved after every step; a restart resumes the same issue with the same worktrees, branch, PRs
  and engine run, and never opens a second PR (a later round is pushed to the one that exists).

## Residual risks and known limits

Stated honestly; none of them is hidden by the tests.

1. **The implement stage can run code (R20).** It may run `node`, `npx` and `npm` in its worktree, and those cannot be
   fenced by tool patterns. A Jira issue written to inject instructions could make that run execute code with the
   operator's git credentials. Defence in depth only: the deny-lists (no push, no gh, no docker, no curl/wget/ssh, no
   Atlassian tools, no `npm install` family), the separate diff review, the local checks, worktrees, and the loop (not the
   model) pushing and opening PRs. Each worktree's `node_modules` is a junction into a real checkout's `node_modules`
   (Sand Bench's, and this repository's for an engine worktree): code that writes there changes what those checkouts
   run, this worker included. The junction is unhooked, never followed, before a worktree is removed.
2. **The claim, close and note stages hold `editJiraIssue`** (labels can only be set through it) and could edit any field of
   the issue. The prompts forbid it and the code verifies the label lists those runs return, but not the other fields.
3. **Only the claim and close runs can change the status.** The record and note runs hold no transition tool (the note
   run still holds `editJiraIssue`, see 2). The claim run is told to move the issue to In Progress and could move it
   elsewhere: on the KAN workflow every transition is open from every status, so Jira itself would not refuse a move to
   Done. The claim run returns the status the transition tool answered with, and the code fails a claim that reports
   another status than In Progress; a claim that reports no status is taken as before, and the status is what the model
   run says it is. As a backstop the read-back before the closing check returns the issue's status, and an issue that is
   already Done (by name, or by Jira's done category) before the worker's own close step is not closed by the worker: it
   is parked `needs-owner` with that reason. That status is reported by a model run, like the description (see 4); a
   read-back that gives no status fails the step instead of passing.
4. **"Description complete" is read by a model run.** The read-back is a model run reporting the description; the code
   assesses that text, but cannot prove the run reported it faithfully. The assessment is by form (a heading or a
   `Label:` line per part), so a description that says everything in other words counts as incomplete: the review is
   told this rule, gets one second round naming the missing labels, and after that the issue waits for you as
   `needs-owner`. The second review is one more paid run; it is not counted as a failed attempt.
5. **An image swapped for another image** in a description with no visible text is not detected by the review's
   append-only check (it compares text and the number of images).
6. **GitHub references** such as `GH-7` in Jira-derived text can still cross-reference something on GitHub.
7. **A case key counts as proof when it appears in any line the worker's diff adds to a catalogue file**, a comment
   included. Mitigated by the diff review and by the case having to run green in the engine.
8. **A squash-merged engine PR cannot fast-forward** the engine worktree to `origin/main`, so its new cases are never rolled
   in and the issue parks after 3 attempts. `poll.mjs` merges with a merge commit, so this needs a hand merge to happen.
9. **A build that fails stops the worker, whoever's change broke it.** The rebuild is taken back and the worker stops at
   the first rebuild command that fails; no attempt is counted, and every issue of that pass stays at `merged`. The
   worker cannot tell whose change broke the build, or whether the machine did (disk space, the network), so all of them
   wait until the owner has looked: a build that failed once for a passing reason stops the worker all the same, and a
   worker started again while the build still fails stops again at the next proof window. A rebuild that is refused
   before anything was built costs no attempt either. What still costs every issue of a pass one proof attempt is a
   rebuild that fails with an error of no known kind (the lock file cannot be written, say): three of those in a row,
   a proof gap apart, park them, and `--retry` gives a parked issue three new proof attempts.
10. **Sand Bench unit tests run as `node --import tsx --test <file>`** in the worktree. That this matches Sand Bench's own
    test runner is a first-run live check.
11. **File names with non-ASCII characters** (git's `core.quotePath` quoting) are not recognised by the deleted-test check
    and the web-rebuild check. Deferred defect.
12. **A stuck execution row** (queued or running for ever) keeps the queue from ever being quiet, so the proof window never
    opens and merged issues wait without parking. `--status` shows them at `merged`; look for old rows in `executions`.
13. **Linked cases** (cases the issue names) are rerun after the gated run but do not count for the closing check. Their
    results are in the record's notes. One that passed is enough for "Verified on" to name the build; one that failed is
    only noted. They are placed like the other cases (their own application, and the staging copy of the Test Engine
    for a case of the engine that names it); one that cannot be placed, and one whose staging copy does not answer,
    is "not run" in the notes, with the reason in the log only. "Verified on" names the gated runs, never the linked
    cases' runs.
14. **A duplicate closing record** can be posted if the worker dies between posting it and saving that it did.
15. **Worktrees of an issue** are removed when it closes or parks; a crash at that moment leaves them for the operator.
16. **A fix the engine's fixer applies** through the case-fix path lives in the engine's catalogue until the fix loop's own
    PR (`scripts/fix-case-loop.mjs`) ships it to this repository.
17. **The file limits of the Jira runs are Claude Code permission rules, not something this code can see enforced.** The
    worker passes them on every run (`--permission-mode dontAsk`, `--disallowedTools`, one `Read(<folder>/**)` rule per
    folder for the review, `--add-dir`), and the tests check exactly what is passed. That the installed `claude` applies
    them as its documentation says (a file outside the two folders is refused, the path patterns match on Windows, the
    Atlassian connector still works from the scratch folder) is a first-run live check, step 2b below. The review can read
    every other file in its two folders, tracked or not: keep nothing secret in `sbe-local-stack` or `gte-jw-reference`
    under a name the deny rules do not cover. The clean Sand Bench worktree is at the `origin/main` of the last rebuild
    (the review does not refresh it); the engine reference is refreshed before each review, and when its `git fetch`
    fails the last fetched `main` is used.
18. **What the put-back after a failed roll-in does not do.** It copies back the files the container had before; a file
    that was new to the container cannot be taken out again with `docker cp` and stays there, unused (the reason names
    it). No seed is run after the put-back, so the database keeps whatever the failed seed wrote. The import check reads
    `import`, `export … from` and `require` lines only: a file a case reads at run time by another route (for example
    `new URL('./x.json', import.meta.url)`) is not checked, and text inside a block comment or a string that looks like
    an import is checked as if it were one (so a doubtful file is refused, not passed). The check cannot tell a file that
    merely exists from one that loads: a case file with a mistake inside it still gets copied, fails the restart, and is
    undone by the put-back. That `docker cp` accepts the Windows path of the backup folder is a first-run live check.
19. **What taking a rebuild back does not undo, and what it rests on.** The earlier image is brought back; the database
    is not, so a migration that ran in part stays, and the earlier api then runs against a newer schema. The clean
    worktree stays at `origin/main`. Only `api` and `web` are asked for their health: a service that starts and answers
    but is broken in another way passes the wait, and the reruns then fail as proof attempts. The `:jira-worker-previous`
    tags are moved at every rebuild, so they hold the image of one rebuild ago only; a stack that was already broken
    before the rebuild is tagged as it is. That docker reports the compose image name the way the code reads it
    (`{{.Config.Image}}`), and that retagging plus `--force-recreate` really brings the earlier image back, are first-run
    live checks. So is what a rebuild command leaves running when the worker stops it at its 30 minutes: the worker
    does not wait for it to end and does not look whether it still runs, it takes the way back at once and says in the
    stop reason that the build may still be running and may undo it. Whether that happens rests on how Windows handles
    the compose program behind the `docker` program that was stopped; it was not checked live. Until it is, treat
    "brought back" after a stopped command as true for the moment it was written only.
    **The earlier image is safe from this repository's space reclaim only.** A reclaim removes every image no
    container uses that is older than 10 minutes (`docker image prune -a`), tagged or not, and once the rebuild has
    replaced the container nothing uses the earlier image, while the wait for the stack is up to 10 minutes. This
    repository's reclaim (`scripts/ops/docker-reclaim.mjs`, run by the scheduled task `GAVRIQ-TestEngine-DockerReclaim`
    and by the fix loop) now skips its run while the worker's rebuild lock is held: `logs/jira-worker.deploy.lock` of the
    reclaim's own checkout, with a live process and a time at most 150 minutes old. Its line in
    `logs/docker-reclaim/reclaim.log` then says "the Jira worker is rebuilding the local Sand Bench". The worker holds
    the lock from before the build until the stack has answered or the earlier images are back. The way back can still
    be lost in four ways:
    - **Sand Bench's own copy of the reclaim** (`scripts/ops/docker-reclaim.mjs` in the Sand Bench checkout, scheduled
      task `SandBench-DockerReclaim`) is a separate file, outside this repository, without this rule, and it prunes the
      same Docker. `schtasks /Query /TN SandBench-DockerReclaim` shows whether it runs on this machine; search that
      file for `jira-worker.deploy.lock` to see whether it has the rule. The remedy there is the same small rule,
      reading this checkout's lock file, or switching that task off;
    - the rule is in the script of the checkout the task runs, so it holds only once this code is merged there, and
      only when the worker's engine root is that same checkout (the default; `--engine-root` otherwise);
    - the fix loop (`scripts/fix-case-loop.mjs`) runs the script named in `DOCKER_RECLAIM_SCRIPT` when that is set,
      and this repository's script only when it is not: a script named there must be a copy with the same rule;
    - a reclaim started by hand with `--force` prunes whatever is held.

    When the image is gone the worker stops with "could not be brought back" and the stack has to be rebuilt by hand
    from a commit that works. The lock is released when the rebuild ends, however it ends. After a rebuild that worked
    the next reclaim removes the earlier image: it is not needed any more, and the next rebuild tags the image running
    then. After a rebuild that could not be taken back the same happens within minutes, because no container runs the
    tagged image: bring it back by hand at once (the two commands under "The proof window"), or it is gone.
20. **The environment check is a look at three addresses**, not a test of the stack: the engine's `/health`, the local
    api's `/health` and the local web's `/`. It is asked before the reruns, not before the rebuild, and not on every
    cycle; the spec's "check everything each cycle and back off under load" is not built. A run meant for the staging
    copy of the Test Engine adds a fourth look, at the staging copy's own `/health`, asked for such a run only; it
    says that something answers at that address, not that the staging copy is fit for the cases (residual risk 29).
    That fourth look is not part of the count below: a staging copy that does not answer is a failed attempt of the
    issue, never an environment fault.
    A fault that comes and goes (four refusals, one good rebuild, four more) never reaches five in a row. The count
    is one for every kind of environment fault, and only a rebuild that works or a rerun that reaches `proved` ends
    it: a review that runs again after a reference worktree fault does not. Faults that lie days apart can so add up
    to five when no proof passed in between; the worker then stops although nothing is wrong any more, and starting
    it again is all it needs.
21. **`--retry` trusts the saved progress.** It changes the state file only. The labels in Jira are the owner's to put
    right first; the worker checks them with its first comment and parks the issue again when they differ. The issue's
    worktrees are made again on the local branches it already has (parking removes a worktree, not its branch; work that
    was not committed when the issue was parked is gone). When a local branch was deleted by hand, the worktree is made
    on a new branch of the same name off `origin/main`: right for a merged issue, whose change `main` holds, but an issue
    parked while implementing then writes its code again. An issue parked before `--retry` existed has no recorded stage
    and can only be forgotten. The engine runs saved before the park are dropped for an issue put back to its proof or
    its reruns, and the cases are queued afresh. One put back to the closing check (parked at `proved`) keeps the
    results of its gated cases as they were read before the park, with the run "Verified on" names for them: the
    reruns are not made again there, only the linked cases' runs are.
22. **A silent failure that is the issue's own cannot be told from a Claude outage.** A run that ends with an error and
    prints nothing is never counted against the issue. If one issue makes a run fail that way every time, the worker
    stops after the third run in a row, and stops again on the same issue after each start: the log line "Claude did not
    answer" names the stage and what the run wrote to its error output. Put right what the error names, or take the
    issue out by hand: put `needs-owner` on it in Jira (the pick leaves such issues alone) and run `--forget` for it. The hourly run ceiling is not an environment
    fault either: the worker just waits its idle time, with nothing saved and nothing counted.
23. **The pick sees the first 20 issues of each group, and only what the search leaves in.** The page is 20 because of
    the Atlassian connector: it shows an answer inline only up to about 20 to 25 KB and saves a longer one to a file,
    and the search run has no tool that reads a file. One issue comes to about 1 KB. The first dry run against real Jira
    asked for 50 issues, the answer was 50.5 KB, and the run ended with "Jira refused the search for Bugs: … too large
    to display …"; 20 issues are about 20 KB and are shown. If 20 issues ever come to more than the connector shows
    (long titles, many labels), the search fails the same way and the pick ends for that cycle with that reason: then
    lower `PICK_PAGE_SIZE` in `apps/jira-worker/src/pick.ts`. The search leaves out, by
    key, at most 100 issues the worker already holds: the ones in work first, then the ones it set aside, then parked and
    closed ones (Jira's labels and status keep most of those out anyway). Issues the worker passes over without
    remembering them (assigned to someone else, an `[IMP-…]` spec in progress) stay in the page, and a page of 20 fills
    with them sooner than a page of 50 would: if the first 20 Bugs are all such issues, the Bugs behind them wait and
    the worker goes on to Tasks. The Bugs search has been run against real Jira by hand: Jira accepts its text and the
    order is right (highest priority first, oldest first inside a priority). The Tasks search, the search for the other
    types and the list of keys (`key not in (…)`) have not run against real Jira yet, and no search has yet come back
    through the worker's own run: the next dry runs show that. Jira refuses a search that names a key which no longer exists (an issue deleted or moved); when a
    search with the list fails, the worker asks once more without it, at the price of one more Claude run each time.
    When a group's search fails for good the pick ends for that cycle: a later group never jumps ahead of one that
    could not be read.
24. **A product fix can close with unit tests alone.** When the work adds no catalogue case and no case waits on the
    issue, nothing is run on the rebuilt local Sand Bench, and the issue still closes once a unit test passed on the
    branch. The record says so in plain words ("Not run on the deployed build: unit tests ran on the branch before the
    merge"), but nothing stops the close. Asking for a case that ran on the build for every product change is your
    decision; it is not built.
25. **"What was done" is the plan the review wrote before the work, not a report written after it.** The closing check
    looks only at whether it is there (20 visible characters, not the placeholder), never at whether it is true or
    matches what was built: the pull requests and the list of changed files show that. A plan over 4,000 characters is
    cut there. The review's check reads the plan as the code writes it; if Jira shows the posted record differently (its
    own markup around the text), the closing check may still refuse it after the proof, and the issue parks with that
    reason after three proof attempts.
26. **What the type check before a pull request does not catch, and where it is stricter than CI.** It fails a round
    only for errors in files the change touches. A change that breaks the types of a file it does not touch (it changes
    a function, and a caller elsewhere no longer compiles) passes, with only the log line that counts such errors, and
    is caught by the repository's CI once the pull request is open, not before; the failed check then comes back as
    the issue's work, at the price of one attempt (residual risk 27). The other way round, an error that was
    already in a touched file before the change counts as the change's: the code cannot tell, and the next round is
    told to correct it. Sand Bench's CI compares its errors with a list of known ones
    (`scripts/deploy/known-typecheck-errors.json` there, empty when this was written); the worker does not read that
    list, so for a touched file it is stricter than that CI. The touched files are the list git gave when the implement
    round ended, and paths are compared without regard to case. An error line that names no file (a broken
    `tsconfig.json`) is not counted when file errors are printed beside it; alone, it is "could not be run". A Sand
    Bench checkout without `node_modules` gives its worktrees no link, so the type check there "could not be run" in
    every round and the issue parks after three attempts, as it already would for its unit tests: run `npm ci` in the
    real Sand Bench checkout. Not seen live yet: the gate has only run against fakes. The same command, tried by hand
    in a scratch project, printed its errors in the form the gate reads, with paths relative to the folder and exit
    code 2, and this repository's whole check took 37 seconds on this machine; that a Sand Bench worktree is checked
    within the 10 minutes is a first-run live check.
27. **What the handling of a failed check on the worker's own pull request does not cover.** The worker itself has
    run none of it against GitHub yet: the code was tried with fakes only. Two of its commands were confirmed against
    this repository on 2026-12-24, with read-only calls made outside the worker: `gh run list --repo <owner>/<name>
    --branch main --workflow ci --status completed --limit 1 --json conclusion` accepted the workflow's display name
    `ci`, and `gh run view <id> --log-failed` printed the log of the one failed job, `smoke`, of pull request #200.
    What the notes keep of a log was then built from that one real log; nothing else
    is claimed as run live. Of each check in `statusCheckRollup` it reads `conclusion`
    and `status` the way `scripts/pr-merger/poll.mjs` does; the other three parts it reads (`name`, `workflowName`,
    and `detailsUrl` for the run id) were not checked against a live answer. `gh pr view <number> --json
    statusCheckRollup` on a pull request with a check shows them. Without a workflow name, `main` is asked for its
    newest completed run of any workflow, which can be a nightly job that has nothing to do with the check; without a
    run id the log is not read and the round is told that it is not known.
    - **In this repository a person usually still has to take `needs-operator` off.** `scripts/pr-merger/poll.mjs`
      looks every 120 seconds and puts `needs-operator` on a pull request at the third look that finds it blocked (a
      failing check or a conflict), so within about six minutes; it then leaves the pull request alone and never
      takes the label off. The worker looks every 5 minutes and its fix round takes longer than that, so the fix is
      usually pushed to a pull request that already carries the label. The checks then pass, nobody merges it, and
      the issue parks at the end of the new merge wait unless a person takes the label off in time. After such a
      park: take the label off, then `--retry`. The worker does not read labels, so its reason cannot say that this
      is what happened: it says the pull request "was not merged within 45 minutes" and that a conflict, a failing
      check or such a label may be holding it. A higher `PR_MERGER_MAX_ATTEMPTS` for the merge script gives the
      worker more time; whether the script should take its own label off when the checks pass again is the owner's
      decision. What Sand Bench's merge agent does with a failed check was not looked at for this.
    - **A `main` that is red costs no attempt and parks nothing.** The environment fault repeats until `main` is
      green: the worker waits 5, 10, 20 and 40 minutes, works on no other issue in those waits, and stops at the fifth
      fault in a row. Started again while `main` is still red, it does the same again. The count is the one shared
      count of environment faults (residual risk 20). A cancelled run on `main` does not count as red, and only the
      newest completed run is read.
    - **Once `main` is green again, a check that failed only because `main` was red is taken as the change's own.**
      GitHub does not run it again by itself and the worker never asks for a rerun, so the failure still stands on
      the pull request: one attempt, and a round told to correct something that may not be the change's. The same
      holds for a check that fails for no reason of the change's (a job that fails now and then). A round that then
      commits nothing leaves the pull request at the same commit, which is not counted a second time: the issue waits
      and parks at the end of the merge wait, unless someone has the check run again and it passes.
    - **Only checks with a conclusion are read.** A commit status set by another service (GitHub lists it with a
      `state`, not a `conclusion`) is not read as failed, by the worker or by the merge script.
    - **The round sees the end of one failed step.** For each pull request the log of one run is read: the run of
      the first failed check that names one. Of it the round gets the last 3,000 characters up to the end of the
      first step that failed (1,500 each when both pull requests of an issue failed at the same look). What that
      does not show:
      - Of several steps that failed, the notes show one: the one whose ending line stands first in what `gh`
        printed. The one real log read was of a run with one failed job; how `gh` lays out the log of a run with
        several failed jobs was not looked at.
      - A step that wrote the line `##[error]Process completed with exit code …` and did not stop the job
        (`continue-on-error`) ends the text at that step, so a real failure after it is not shown. This
        repository's `.github` has no `continue-on-error`; Sand Bench's CI was not looked at.
      - A step that fails without that line is cut at the last line of the log that starts with `##[error]`, and
        that may be a line written after the failure. In the one real log read the command that ended with exit
        code 2 was followed by the line, and the clean-up wrote no `##[error]` line; whether a failed action, or a
        job stopped at its time limit, writes the line was not looked at.
      - A failure that leaves no line that starts with `##[error]` falls back to the end of the log, clean-up
        included: its last 3,000 characters as before, but without the columns at the start of the lines (and
        with every line end made a plain line feed).
      - Where the step ends is read from the markers in the log, and only from a line that starts with one once
        the columns are gone: in the one real log read all fifteen `##[error]` stood there. A tool that prints a
        line of its own that starts with `##[error]Process completed with exit code`, earlier in the log, ends
        the text there. Lines that start in another way than those of that log (not with the job, the step and a
        timestamp, and not with the marker itself) show the worker no marker, and the notes are then the end of
        the log.
      - A cause that stands more than 3,000 characters above the end of the step (the first of a hundred type
        errors), or in the run of another workflow, is not in the notes; the names of the failed checks are (the
        first ten of a pull request).
      - A log of more than 10 MB cannot be read at all, that being the most one command of the worker may print;
        the round is then told that the log is not known. Up to that size the whole log is read and cleared of
        `.env` values before it is cut (it used to be the last 100,000 characters only).
      - This was built from one real log, of one type-check failure. How other failures of this repository's CI,
        and the logs of Sand Bench's CI, are laid out was not looked at.
    - **A push that GitHub refuses is never forced.** A branch that went two ways (someone else pushed to it and it
      cannot be brought up by fast-forward) fails each attempt and parks the issue after three; a person has to put
      the branch right.
    - **A pull request merged while a round runs: what the record and the proof then rest on.** The record goes back
      to what the worker itself last pushed. Commits a person pushed to the branch by hand before the merge are on
      `main` and are not listed in it. The commits of the overtaken round stay on the local branch until a person
      moves them: for an issue with new test cases in this repository that means one park, and the by-hand steps of
      its comment, before the proof can run (see "The safety model"). Whether a round was overtaken is judged by
      whether one started since the last push, not by comparing commits; git itself decides at the proof whether the
      worktree can be fast-forwarded, so a round that committed nothing parks nothing. Two cases are not covered. A
      merge in the moment between the worker's look at the pull request and its push: the push then goes to the
      branch of a merged pull request, and the record lists that round. And a state that the code before this rule
      saved in the middle of a later round: what was pushed is then taken from the record as it stood when the next
      round started.
    - **The text of the pull request is the first round's.** Title and body are written when it is opened and not
      rewritten after a later round (the worker never edits a pull request), so the files and tests listed there can
      be behind what the branch holds.
    - **A pull request whose commit GitHub does not name** (no `headRefOid` in the answer) is handled once and not
      again: a later failure on it is not taken up, and the issue parks at the end of the merge wait.
28. **A cycle cannot be kept to one issue, and a step that has begun runs to its end.** There is no option that makes
    the worker prove merged issues only, or work on one named issue only. A cycle with no issue in work and no proof
    window open takes the next issue from Jira, and that issue's review writes to Jira (the parts added below the
    description, `worker-reviewed`, a comment) before a stop file made in the meantime takes effect. On a machine
    whose engine queue is rarely quiet (other loops keep queuing runs), merged issues therefore wait for their proof
    while the worker goes on taking new ones: the proof comes before a pick in every cycle, but only when its window
    is open. The first live run met both (see "What the first live run showed"); the proof has been seen live only as
    far as its first run, which the engine refused.
    For a supervised run, the stop file and a look at the queue before each `--once` are the only controls.
29. **What running each case on its own application and environment rests on, and what has not been seen.** The
    worker was made to ask for the application after the first real proof was refused by the engine, and to send a
    case of the engine that names `engine-staging` to the staging copy after the owner's decision of 2026-12-24 (see
    "Each case is run on an environment the worker may use for its application" under "The proof window"). Neither
    has run live through the worker. The staging copy was deployed on 2026-12-24 and looked at read-only; no case
    has been run on it.
    - **Whether the three cases of KAN-2050 pass on the staging copy is not known.** Seen live on 2026-12-24,
      read-only, with nothing run: the three (`TE-CHAOS-REFUSED-CASE-SAVED`, `TE-CHAOS-REFUSED-RUN-VERDICT`,
      `TE-CHAOS-UNKNOWN-LABEL-SAVED`) name the environment `engine-staging`; their first step looks for the case
      `TE-FIX-PASS` and skips the case when it is missing; and `GET /api/v1/test-cases/TE-FIX-PASS` answered 404 on
      `engine-local` (the last two from the reviewer of the earlier change). With this change the worker queues the
      three on `engine-staging` when the engine lists it as active and does not have it as anything but up, and no
      longer on `engine-local`. The staging copy was deployed that day with the repository's script. From the
      deploy's own output and the controller's read-only calls after it ("What was seen live, and what was not"
      under "The proof window" has all of it): the deploy created the fixtures, `TE-FIX-PASS` among them, and
      `GET /api/v1/test-cases/TE-FIX-PASS` on the staging copy answered HTTP 200; the staging copy listed no worker;
      the engine listed `engine-staging` as `active` with the state `up`; and a dry run of the three cases on
      `gavriq-test-engine` and `engine-staging` answered `total_cases: 3` and `excluded: []`, and queued nothing.
      None of the three was run there, by the worker or by hand. The rest is a reading of the cases and of
      `deploy/engine-staging/README.md`, not something that was run: cases of this kind act as a worker themselves,
      so they need a target that holds the self-test fixtures, has no live worker and has an empty queue, and they
      report `skipped` where that does not hold. So a staging copy that is listed and answers its health check is
      not enough by itself: it must be one the script deployed (fixtures put in, no worker), and nothing else may
      be running on it when the run comes. A case that is skipped there is not a pass, and the proof attempt fails
      for it as it would have on `engine-local`.
    - **The staging copy is not the worker's, and it can be gone when a run is due.** Seen live on 2026-12-24, in
      the engine's list after the deploy: the entry `engine-staging` carries the settings of a stack the engine
      looks after itself (`config.infra`), and where the engine has that stack (`config.deployment.state`, `up`
      then). Read in the code (`deploy/engine-staging/deploy.mjs`, `apps/api/src/infra.ts`), not seen live: the
      engine takes such a stack down on its own when nothing has run on it for 12 hours or when it has been up for
      48 (its defaults; both can be set otherwise), never while a run is on it, and a person can take it down with
      `deploy.mjs down`. The entry keeps the status `active` all the while, and the state says where the stack is.
      The worker reads that state. A staging copy the engine has taken down, is taking down or is deploying fails
      the proof attempt of an issue that needs it, with the state in the comment; one the engine still has as up
      that does not answer fails the attempt at the health question. Neither is an environment fault: the worker
      does not wait and does not stop, and it goes on with the issues that need no staging copy. No wait lies
      between the attempts, so the issue is parked with `worker-parked` within three cycles. If the engine's
      take-down works as its code reads, that is how every issue ends whose proof comes after the staging copy was
      taken down, and it needs a person each time: the worker never deploys the staging copy. Deploy it again
      (`node deploy/engine-staging/deploy.mjs deploy`), take `worker-parked` off the issue, and run
      `--retry KAN-<n>` with the worker stopped. These notes are not written from a look at whether the engine's
      own take-down runs on this machine, or at the hours set here.
    - **A run asked for on a staging copy the engine has as down makes the engine deploy it by itself.** Also read in
      the code (`deployFirstIfDown` in `apps/api/src/infra.ts`), not seen live: for an environment it looks after
      and has as down, the engine answers a new run with HTTP 202 and no run id, deploys the stack, starts the run
      when the deploy has worked, and takes the stack down after it (its defaults); while it has the stack as being
      deployed or being taken down it refuses a run with HTTP 409. The worker reads the state from the list and
      asks the staging copy's health before it queues anything, so its request does not get that far while the
      engine has the stack as not up or the stack does not answer. It still can when the state changes between the
      reading of the list and the request. The worker then counts a failed attempt with the engine's words ("the
      engine queued the run but sent no run id", or the HTTP 409), does not read that run, and the engine goes on
      with its deploy and its run. When the engine's note and the real stack differ (a stack that runs while the
      engine has it as down), the worker goes by the engine's note: the attempt fails with that state and nothing
      is queued.
    - **The health question goes to the address the engine's list gives.** The worker does not check that the
      staging copy is what answers there: any plain `http` or `https` address in the entry `engine-staging` is asked
      for `/health`, and a success counts as up. The address is saved in the state file with the run, and it is
      written as it is into the log and into the comment on the issue when an attempt fails because nothing
      answered there. An entry without a usable address is not asked at all; a staging copy that is gone while the
      engine still has it as up then costs the issue its proof attempts at the closing check, each after a run
      that gave no result.
    - **The engine and the local Sand Bench are still asked first.** An issue whose cases all run on the staging copy
      waits too while the local Sand Bench does not answer (the check does not look at where the cases run).
    - **The engine's auto-fix loop is also switched on for an engine case that fails at the proof.** The case-fix path
      is the same for every row of the table: a run with auto-fix on (3 attempts), then a fresh run with it off, on
      `gavriq-test-engine` and the environment the case failed on (`engine-local` or `engine-staging`) for a case of
      the engine itself. Whether that loop does anything meaningful for such a case has not been seen on either
      environment: no engine case has gone through it from the worker, and the loop was not looked at for this
      application.
    - **The rows are a convention.** The engine keeps no link between an application and an environment, so the
      table in `apps/jira-worker/src/engine.ts` is the only place that says `gavriq-test-engine` runs on
      `engine-local` or `engine-staging`. If a default environment is renamed or retired in the engine (`local-dev`
      is retired there), the run is refused and the proof attempt fails with the engine's words until the table is
      corrected. For the staging copy the worker says so itself, before it queues (the four texts under "The proof
      window"). The same convention decides for the Sand Bench cases that name `sand-bench-staging` (2,130 on
      2026-12-24): they run on `sand-bench-local`, and would have to be given a row before they could run anywhere
      else.
    - **The application is asked at the proof, not when the case is written.** A new case in an application without a
      line in the table is found only after the merge, and then costs the issue its proof attempts. The question is
      one read per case, asked again each time a case has to be queued again.
    - **A long key** (over 90 characters) is found through the engine's search (the first 5 matches), which leaves out
      archived and deprecated cases: a case the search does not list counts as one the engine does not know.
    - **One run that cannot be queued fails the attempt although the other was queued.** The run that was queued is
      taken out of the record with the failed attempt and never read; the engine still runs it, and the next attempt
      queues its cases again. With a refusal that repeats, three attempts leave three such runs behind.
    - **Saved runs are trusted as they are.** A run in the state file is waited for under the application and the
      environment saved with it, and a run on the staging copy is asked for its health at the address saved with it;
      nothing asks the engine again whether these are still right, and a run saved before the worker asked for the
      application is taken as a Sand Bench run without being checked.

## First supervised run (checklist)

Do these in order, watching; the owner decides when to go past step 2. Until the code is merged, load `.env` and add the
three path options as in "The three checkouts" for steps 1 and 3 (the dry run does not refuse without them, but its spec listing then
fails and every `[IMP-…]` issue is passed over).

1. `node --import tsx apps/jira-worker/src/worker.ts --once --dry-run`: the next KAN Bug is printed with its completeness
   result, and nothing changes in Jira. Check the line "N open Bugs listed": the issue named first must be the oldest of
   the highest-priority open Bugs (compare with the same search in Jira's own issue view), which shows that Jira accepts
   the search and its order. Run it once more with a saved state that holds at least one skipped or in-work key (after
   step 3), so the `key not in (…)` part is checked too; the line then says how many were left out. If the run ends with
   "Jira refused the search for …" and the words "too large" or "saved to a file", the page was more than the connector
   shows the run: lower `PICK_PAGE_SIZE` (residual risk 23). The first dry run ended that way with a page of 50; the page
   is now 20, and the Bugs search itself was accepted by Jira with the right order when run by hand.
2. The KAN workflow and the transition tool were checked against real Jira on 2026-12-24, read-only, on KAN-2050
   (nothing was changed), and the claim and close prompts were made to match what the check showed:
   - the workflow has four transitions, each open from every status, none with a screen or a required field: To Do
     (id 11), In Progress (21), In Review (31) and Done (41). A transition has the name of the status it leads to, and
     no resolution is asked for on the way to Done;
   - `transitionJiraIssue` takes the status to land in (`targetStatus {"name": "Done"}`, which the prompts use) or a
     transition by name, and answers with the status the issue landed in. The claim run returns that status, and a
     claim that reports another status than In Progress fails;
   - the connector has no tool that lists an issue's transitions: `listJiraIssueTransitions` is only an operation
     behind its `executeRead` tool, which the worker gives to no stage. It is no longer in the tool list or in a prompt;
   - the tool's `fields` is a list of entries, `[{"name": "Resolution", "value": {"name": "Done"}}]`, not an object. The
     close prompt carries that shape only for the case that the tool itself reports a required resolution; on this
     workflow it is not used.

   One real transition has been made since: on the first live run the claim moved KAN-2050 from To Do to In Progress,
   put the label `jira-worker` on it and wrote the comment "started on branch …", which is what the claim run is
   asked to do. The move to Done by the close run is still to be seen live (step 3). If the workflow
   is changed later (a screen, a required field, a renamed status), make the read-only check again and correct the
   prompts before the worker runs (`apps/jira-worker/src/prompts.ts`, `claimPrompt` and `closePrompt`; the tool list is
   in `apps/jira-worker/src/claude-run.ts`).
2b. Check the file limits by hand, from an empty folder, with the flags the worker passes (built in
   `apps/jira-worker/src/claude-run.ts`: `toolsFor`, `disallowedFor`, `readRuleFor`): a run with the review's flags and
   `--add-dir D:/smchandrupatla/sbe-local-stack --add-dir D:/smchandrupatla/gte-jw-reference` can read a source file in each
   folder, cannot read `D:/smchandrupatla/gavriq-test-engine/.env`, a file under a `logs/` folder or any file outside the
   two folders, and prints no warning about a rule it does not understand; a run with the note stage's flags has no file
   tool at all; and the Atlassian tools still answer from that empty folder.
3. `--once` on one small, well-described Bug while watching: the worktree, the PR, the merge by Sand Bench's merge agent,
   the rebuild, the reruns and the closing record, and that the Jira closes only after the closing check passes. The
   claim's transition was made once (step 2); the close's has not been made yet. Check in Jira that the claim moved
   the issue to In Progress and the close moved it to Done, each at the first try and with no field asked for. Also check
   that the Sand Bench unit test ran under `node --import tsx --test` (limit 10). While the rebuild and its wait for
   the stack run, check that `docker image ls` shows `sand-bench-enterprise-api:jira-worker-previous` (and `-web` when
   the web was rebuilt); some minutes after the rebuild has ended a space reclaim removes it again, which is right.
   When the reclaim that runs has the rule of residual risk 19 (this code merged into the checkout the task runs),
   `logs/docker-reclaim/reclaim.log` there shows "skipped: the Jira worker is rebuilding the local Sand Bench" for
   the time of the rebuild. Check also that
   the log has no "environment check" line while everything is up. Read the closing record in Jira: the review's plan
   stands whole under "Root cause or design" (Jira did not cut or reflow the long line), the notes, if any, come last,
   and "Verified on" says what really ran; the closing check read that same comment back and passed.
   One `--once` does not get that far: the cycle ends when the pull requests are merged, and the rebuild, the reruns
   and the close need a later cycle with a proof window open. A cycle started without one takes the next issue
   instead, and its review writes to Jira (see "One cycle" and "Stop" above). So watch the engine queue before each
   further `--once`, and make the stop file as soon as the issue is where you want it. The first live run got as far
   as the merged pull request: see "What the first live run showed" below.
4. Only then, and once the code is merged, start the loop with `.tmp/start-loop.sh` and leave it running; write down what the first hours looked like.

### What the first live run showed (KAN-2050, 2026-12-24)

The first `--once` cycle on a real issue took KAN-2050, wrote its review into Jira, claimed it (To Do to In Progress,
the label `jira-worker`, the comment "started on branch …"), built the work (three engine test cases and one test
file; no product change) and opened this repository's pull request #200. That pull request is merged.
What needed a person, and why:

- **The check of the pull request failed, and the worker had no answer to it.** CI's `smoke` check
  (`npm run typecheck`) failed on #200: the worker's new test file had four type errors (a value that could be
  undefined; the test run itself, `node --test`, does not check types). The worker made no type check before it
  opened the pull request, and it had no step for a failed check on its own pull request.
  `scripts/pr-merger/poll.mjs`, which merges only when every check passed, labelled #200 `needs-operator`; the worker
  would have waited its 45 minutes and parked the issue. A person corrected the test on the branch (commit
  `2b78c5b`), and #200 was merged after `main` had been merged into its branch.
- **`main` did not pass the type check either at that time**: 14 lines in a catalogue file the change did not touch
  failed it, and with it the `smoke` check of every pull request and every push. A person corrected that too (commit
  `6af99e6`, pull request #201).
- **Two statements of these notes were wrong**, and are corrected above: a review that has started writes to Jira
  before a stop file takes effect ("Stop"), and a cycle with no proof window open takes a new issue ("One cycle").
- **The log said too little**: it showed the pick and the merge, and the stages in between stood in the state file
  only.

What was changed after it, none of it run live yet: a type check before any pull request (the four errors in the new
test would have failed the round before a pull request was opened; the 14 errors of `main` would have been counted in
the log and not held against the change), the handling of a failed check on the worker's own pull request (both under
"The safety model"; residual risks 26 and 27 say what they do not cover), and a log line for every stage change
("Files"). With `main` red as it was, the second of these would have waited as an environment fault until `main` was
green and then taken the failed check as the change's own: the case residual risk 27 describes. A review of that
handling added two things, also not run live: `main` is fetched after the pull that comes before a later round, and a
pull request that is merged while a round runs no longer leaves that round's files and tests in the issue's record
(both under "The safety model"). Then the log of #200's failed check was read from GitHub, outside the worker: its
last 78 lines were the job's clean-up and the log of its database, and the 14 type errors stood above them. A fix
round would have been told which check failed and not why. The notes now hold the end of the step that failed
(residual risk 27 says what that does not show); this too has not run live.

**The proof has been seen live only as far as its first run, which the engine refused.** During that first run the
engine queue never emptied (some execution other than the worker's own was always queued, preparing or running), so
no proof window opened. Later the same day KAN-2050 reached the proof. Its three new cases were rolled into the
engine (the controller found them there, automated and active), and the first proof attempt then failed: the worker
queued the run on Sand Bench's application, the three cases belong to the test engine's own, and the engine answered
HTTP 422 "No runnable cases match this application, environment and scope". The worker now asks the engine which
application each case belongs to and which environment it names, and runs it on an environment of its own table
("Each case is run on an environment the worker may use for its application" under "The proof window", with what
was read from the engine afterwards; residual risk 29 says what that rests on). This has not run live: no engine
case has been run through the worker yet. Nothing about a rebuild of the local Sand Bench was reported from that
pass. The roll-in of new cases is the only part of the proof that has been seen to work. A rebuild, a run of cases
that gives results, the closing record and the move to Done are all still to be seen: everything step 3 lists from
"the rebuild" on is unchecked. The three cases of KAN-2050 name `engine-staging`: the worker now queues them on the
staging copy of the Test Engine when the engine lists it as active, does not have it as anything but up, and it
answers its health check; it fails the attempt in plain words when one of these does not hold. The staging copy was
deployed on 2026-12-24 with the repository's script and looked at read-only ("What was seen live, and what was not"
under "The proof window"). No case has been run on it: whether the three pass there is not known (residual risk
29, its first point).

## Files

- `logs/jira-worker.state.json` saved progress (per issue, and the environment faults, the wait and the last stop the
  worker made itself); `.lock` beside it is the single-instance lock (pid, start, heartbeat).
- `logs/jira-worker.log` the worker's own log (no `.env` values; no Jira bodies). Every change of an issue's stage is one
  line there, for example `KAN-123: implementing → pr-open`: the key and the two stage names, nothing else. A step that
  keeps the stage writes no such line, and a step back (`pr-open → implementing` after a failed check) or a park
  (`pr-open → parked`) is written like any other. `grep "KAN-123: " logs/jira-worker.log` shows where an issue has been.
  The first live run's log showed only the pick and the merge; these lines were added after it and have not been seen
  in a live log yet. The log grows without limit; rotate it by hand.
- `logs/jira-worker.stop` the stop file.
- `logs/jira-worker.scratch` the empty folder the Jira runs start in (beside the state file; keep it empty).
- `D:\smchandrupatla\gte-jw-reference` the engine reference worktree the review reads (see "What it changes").
- `logs/jira-worker.deploy.lock`, `.paused`, `logs/jira-worker.deploy.last` the rebuild lock, the paused engine workers, the
  end of the last rebuild.
- `logs/jira-worker.deploy.lock.catalogue-backup` the engine container's catalogue files as they were before the last
  roll-in (`catalog/`), and single files looked up for the import check (`probe/`). Replaced at each roll-in.
- Code: `apps/jira-worker/src/worker.ts` (entry point), `wire.ts` (real dependencies), `cycle.ts` (the state machine), and
  the modules it names. Tests: `tests/jira-worker-*.test.ts`.
