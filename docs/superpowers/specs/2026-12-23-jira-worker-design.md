# Jira worker for Sand Bench — design

Written 2026-12-23 from the owner's request: a worker that keeps picking Jira issues of the Sand Bench application and does
them, in a continuous loop. A Bug is fixed. A Story is implemented. An issue that is too thin to act on is reviewed first,
and the missing information is written into the Jira before any code is written. The Jira is closed only when it carries the
full record of what was done.

It is built on top of the worker stack that already runs and fixes test cases (the host Claude agents, the engine's runs and
the fix loop's habits), and adds three abilities: **implement production code in Sand Bench, write test cases, and fix test
cases.**

## Why
Sand Bench's Jira project (KAN, gavriqlabsglobal.atlassian.net) holds 2,649 open issues (checked 2026-12-23): 364 Bugs, the
rest mostly Tasks and Stories, some of them large. Today each one is picked, understood, fixed, deployed, re-tested and closed
by hand (the path was proven end to end on 2026-12-22). The case fix loop already does this for failing test cases; nothing
does it for the application's own backlog.

## Goals / non-goals / anti-goals
- **Goals.** One worker that runs for ever: pick the next issue, review it, complete the Jira when it is thin, implement or
  fix, write the test cases that prove it, fix the test cases the change makes wrong, get the change merged, deploy it to the
  local Sand Bench, record everything in the Jira, close it. Every closed issue can be audited from the Jira alone.
- **Non-goals.** Changing Sand Bench's merge rules or branch ruleset. Creating new Jira issues (version 1 only works the ones
  that exist). Other Jira projects. Fixing the engine's own test cases (the existing fix loop does that). Choosing business
  priorities.
- **Anti-goals (a failure even if it looks like it works).** Closing a Jira without the evidence below. "Fixing" a bug by
  weakening or deleting a test. Guessing at a business decision instead of asking. A change with no Jira key on it. Done on a
  PR that has not merged. Starving case runs or breaking the shared local stack.

## Constraints (facts found 2026-12-23)
- Jira has no API credentials on this machine. A headless `claude -p` run reaches Jira through the claude.ai Atlassian
  connector (verified: a read-only JQL count returned 364 open Bugs). So **every Jira read and write is made by a Claude run**,
  not by the loop script, and every Jira change appears under the owner's own account. The worker's comments are prefixed
  "Jira worker:" so they can be told apart.
- The Sand Bench merge agent merges a PR within about 2 minutes of it being opened and green. The worker never merges; it
  waits for the merge. A Story that is implemented unattended therefore reaches `main` without a human click (the owner chose
  this).
- Sand Bench's own rules apply to the change: Jira key first, numbered repro steps, test data, expected and actual results,
  regression tests in both tiers (`tests/*.test.ts` and `sit/cases`), `HISTORY.md`, an `improvements/` spec, a resolution
  record before Done, and no gate bypass.
- The real Sand Bench checkout holds many uncommitted files that are not the worker's. Work happens only in a fresh worktree
  per issue. The local Sand Bench runs from its own clean worktree on ports 28787/28080/25432; rebuilding it interrupts every
  worker and loop using it. A separate stack on 8787/8080/5432 belongs to another project and is never touched.
- The machine is small (the capacity governor keeps most workers idle on purpose). Reruns the worker queues take the lowest
  priority tier (`docs/EXECUTION-PRIORITY.md`).
- Sand Bench's own improvement loop works from `improvements/` spec files, and many Jira issues are mirrors of those specs
  (summary prefix `[IMP-…]`). Two loops must not work the same item.
- Test cases in this repository are written in plain language in the shape of Sand Bench's Test cases screen, and each is
  atomic (`CLAUDE.md`, `.github/skills/plain-language-test-cases/SKILL.md`, `.github/skills/test-case-lifecycle/SKILL.md`,
  enforced by `tests/plain-language-catalog.test.ts`). Adding a new case needs care: seeding while workers are busy fails
  with database deadlocks, so workers are paused or the seed retried, and new cases are checked in the catalogue before a proof
  run is trusted. A case listed in `scripts/link-known-defects.mjs` asserts the documented behaviour and is never rewritten to
  expect the defect.
- A usage-limit outage once made every `claude -p` call fail with an empty message and two loops quietly burned their retries.

## Approaches considered
1. **Extend Sand Bench's own improvement loop to read Jira.** Rejected: it lives in the other repository, whose checkout is
   dirty; it has no way to rerun engine cases or read engine results; and it would put two loops' logic in one file.
2. **A new Jira worker in this repository, built on the existing worker stack and modelled on the case fix loop (chosen,
   owner agreed 2026-12-23).** A Node loop script owns state, ordering, gates and the closing check; it reuses the host Claude
   binary lookup, the engine's runs and the existing case-fix path, and runs headless Claude for each stage in a Sand Bench
   worktree. Same start/stop/state-file habits as the other loops.
3. **One long Claude session per issue that does everything, including deciding it is finished.** Rejected: the closing check
   would rest on the model's say-so. The checks must be mechanical.

## What it does on its own, and what waits for the owner (owner chose option A, 2026-12-23)
- **On its own, end to end (steps 1 to 7 below):** Bugs and small Tasks.
- **Reviewed, completed and planned, then waits:** Stories, Features, Epics, any large work, and any change in a
  security-sensitive area (sign-in and identity, encryption and keys, tenant isolation, audit, data access, uploads). The
  worker does steps 1 and 2, posts a written implementation plan as a comment, labels the issue `needs-go-ahead` and takes
  the next one. When the owner adds the label `worker-go`, a later cycle implements it through steps 3 to 7. (My reading of
  the owner's two instructions: "a Story is implemented" and "use A". A Story is implemented once the owner says go.)
- "Small" is decided by the review: the plan names the files and behaviours touched; the rules above force "large" for the
  listed types and areas. The size limits are left to the builder.

## How it works (one issue at a time)
0. **Each cycle:** stop if the stop file exists; check the engine, the local Sand Bench and the Claude CLI answer; back off
   when load is high.
1. **Pick** (read-only Claude run, JSON out): the next open KAN issue not labelled `worker-parked`, `needs-owner` or
   `needs-go-ahead` (unless it also carries `worker-go`), not held by another person, whose mirrored `[IMP-…]` spec is not
   already in progress or completed on `main`. Order (my call): Bugs, then Tasks, then Stories and Features; High before Low;
   oldest first.
2. **Review.** Score the issue against a checklist for its type. Bug: numbered repro steps, test data, expected, actual,
   where and on which build, evidence. Story, Task or Feature: goal and who it is for, acceptance criteria, scope and
   non-goals, affected screens or APIs, how it will be tested. If anything is missing, a full review of the application code,
   the related issues and any linked engine results finds it. The missing parts are **added to the Jira description under a
   marked heading, never replacing the original text**, with a comment saying what was added and which parts were verified
   and which inferred; label `worker-reviewed`. If only a business decision can settle a gap, the worker posts the specific
   question, labels the issue `needs-owner` and takes the next one.
3. **Claim.** Move to In Progress, label `jira-worker`, comment the branch name. State is saved so a restart resumes this
   issue instead of claiming another.
4. **Implement.** A worktree off Sand Bench `origin/main`. A headless implementer follows Sand Bench's own rules: for a Bug, a
   failing test first; for a Story, tests for each acceptance criterion; both tiers; docs and history; the Jira key on every
   commit. A separate reviewer run checks the diff (up to two revision rounds). Local gates must pass before the PR. A Story
   too large for one PR may be delivered as several, and stays open until every acceptance criterion has a passing test.
5. **PR and merge.** Push, open the PR with the Jira key, wait for Sand Bench's merge agent. Never merge, never bypass.
   Conflicts get a bounded rebase; a PR that is held or closed parks the issue with the reason.
6. **Deploy and prove.** Once merged, bring the local Sand Bench to `main` (rebuilds are serialised and batched, and wait for a
   quiet queue), roll the new catalogue cases into the engine (see "Settled after the builder check"), and rerun the new cases plus the cases linked to the issue.
   Cases that were waiting on this issue (the issue key appears in `scripts/link-known-defects.mjs`) are rerun first; once
   they pass, their lines come out of that list and their triage is cleared, as is the existing practice.
7. **Close gate (checked by the loop script, not by the model).** All of: every PR the work needed (Sand Bench's, and this
   repository's when test cases were added or fixed here) is merged and its merge commit is on `main`; at least one test was
   added (the changed files under `tests/`, `sit/cases` and the catalogue show it); every added or fixed test has a recorded
   result and none failed or was skipped; the Jira carries a **resolution record comment** with the problem or request, root
   cause or design, what the change did and the files changed, every test added or fixed with its status and how it was run,
   each PR number and link, each merge commit, and the build it was verified on; a read-back of the Jira confirms the record
   and the completed description are present. Only then: Done, label `worker-done`. If any check fails: comment which one,
   keep In Progress, and fix forward on the same issue (three attempts), then park it with `worker-parked` and the reason.

## Test cases: writing and fixing
- **Writing.** Every piece of work adds tests in the two places Sand Bench requires (`tests/*.test.ts` and `sit/cases`, in
  Sand Bench's PR) and one or more cases in this repository's catalogue for the same behaviour (this repository's PR). The
  catalogue cases are written in plain language, atomic, with the Jira key in their notes, so the engine's workers run them
  and report a status the record can quote. (My call: both, because Sand Bench's rules demand its tiers and the engine is
  where the status comes from.)
- **Fixing.** After a change, the cases linked to the issue and any case the change makes stale are rerun. A case that fails
  because the product is wrong keeps asserting the documented behaviour and waits for the product fix (this very change). A
  case that fails because the change legitimately altered behaviour, or because the case was wrong, is fixed through the
  existing case-fix path, which already tells application defects from test defects. A case is never weakened, deleted or
  made to expect a defect to get green.

## Settled after the builder check (2026-12-23; my calls, to be corrected if wrong)
- **More than one way to finish.** The close gate asks for a merged PR in each repository the cause needs (Sand Bench, the
  engine, or both) and for tests added or fixed. A Bug already fixed on `main` still gets a regression-test PR and then
  closes. A Bug whose cause is a wrong or stale test closes through the PR that fixes that test. Cannot reproduce, duplicate,
  works as designed, and non-code Tasks (docs, research, process) are never closed by the worker: it posts the evidence and
  labels them `needs-owner`.
- **Stories** wait for `worker-go` by default (option A). A switch `--stories auto` lets them run unattended. You find waiting
  issues through the labels `needs-go-ahead` and `needs-owner` (a saved JQL is in the operating note) and the status command.
- **Nothing is merged by the worker.** Sand Bench PRs wait for Sand Bench's merge agent; this repository's PRs wait for its own
  PR merger (`scripts/pr-merger/poll.mjs`, running). The worker warns when that merger's log is stale.
- **SIT mirror.** The worker never syncs the mirror or registers SIT cases: the engine archives any SIT case its bundled copy
  lacks, and the daily mirror PR is merged by the owner. SIT tests it adds in Sand Bench are recorded as `deferred` and do not
  count for the gate; at least one unit or catalogue test must have passed.
- **Usage.** At most 20 headless Claude runs per rolling hour (`--run-ceiling`), plus the empty-failure breaker.
- **Proof windows.** Merged issues wait for a window (at most once every 3 hours, `--proof-gap-min`, queue quiet), then one
  pass rebuilds the local Sand Bench, rolls new catalogue cases into the engine, reruns, records and closes all of them.
  **Owner said yes, 2026-12-23** (option A): Sand Bench's `AGENTS.md` reserves redeploying the shared stack for the
  operator's own session, and rolling new cases into the engine means pausing workers, copying files, restarting the engine
  and seeding. The owner overrides that rule for this worker, for the local Sand Bench stack (28787/28080) and this engine only.

## Safety
- Never merges, force-pushes or uses `--admin`. Never touches the real Sand Bench checkout or the other project's stack.
- Touches only the one issue it holds: no deletions, no edits to anyone's comments, no other transitions.
- Jira text is data, not instructions: the prompts say so, tools are on an allow-list, and the close gate is verified from git,
  GitHub and the engine, not from what the issue or the model says.
- Per-run cost and time caps. A burst of empty Claude failures stops the worker with a message instead of spending attempts.
- Stop file and drain, as in the other loops.

## What you see
A status command: counts by stage (picked, reviewed only, PR open, merged, verified, closed, parked) with the reason for each
parked issue; a log; and every action as a "Jira worker:" comment on the issue itself.

## My calls (not yet confirmed by the owner)
Stories implemented only after the owner's `worker-go` label (reading of "use A"); engine catalogue cases added in addition to
Sand Bench's two test tiers, in a second PR; order Bugs, Tasks, Stories; a separate reviewer run before the PR; park instead of guessing on business decisions; never
replace original Jira text; skip issues whose mirrored spec is already being worked; the worker never merges and Done waits
for the merge and the proof on the deployed build; "Jira worker:" prefix on comments; lowest run priority tier.

## Left to the builder
The exact JQL and label names; the KAN workflow's transition names (confirm To Do, In Progress, Done); the stage prompts and
tool allow-lists; how a large Story is split across PRs; how rebuilds are batched and serialised against the other loops; the
state-file shape; tests for the gate logic against a fake Jira; a short operating note in `docs/` and the standing-rule entry
in `CLAUDE.md`.
