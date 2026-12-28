# GAVRIQ Test Engine — working rules

## Test cases, suites and runs: plain language, Sand Bench representation (standing instruction)

**Naming across the two products (owner decision, 2026-12-10).** In Sand Bench Enterprise the screens that show test cases, test suites and test runs are now called **Drills**, **Drill sets** and **Drill runs** (one name, Drill run, covers a run of one drill or of a whole drill set). The change there is labels only. This engine keeps the words test case, test suite and test run in its code, API, data, catalogue and reports, and the representation rule below is unchanged: where it says "Sand Bench's Test cases screen", read the Sand Bench Drills screen (formerly Test cases).

Every test case in this repository is represented the way Sand Bench's Test cases screen represents one — Title, Test ID, Priority, Status (from the latest run), Owner, Component, Environment, Estimated duration, Tags, Visibility, **Objective**, Preconditions, numbered **Steps** (what is done / what should happen / data used), Dependencies, Automation link, Overall test data, Attachments, triage notes, Notes and Watchers — and is **written so a reader with no technical background understands it**. Suites are name + member cases; runs record a result per case with its environment, duration, who triggered it and **remarks** in plain words.

Rules and enforcement: `.github/skills/plain-language-test-cases/SKILL.md` (full rule set), `.github/instructions/plain-language-test-cases.instructions.md`, `tests/plain-language-catalog.test.ts`. The atomic-lifecycle rule for cases is `.github/skills/test-case-lifecycle/SKILL.md`.

Related code: `apps/api/src/catalog/types.ts` (CaseDef), `apps/api/src/catalog/plain-language.ts` (narrator + screen fields), `apps/api/src/routes/test-bench.ts` and `routes/test-cases.ts` (API), `apps/api/public/catalog/testbench.js` (console screens), `apps/api/src/seed-realistic-catalog.ts` (seed).

## Execution priority: skipped first, then failing, then run passing cases to 10 (standing instruction)

Owner decision, 2026-12-20. Whatever runs work, in whichever loop: **(0) cases not run or skipped go first**; once that bucket is clear, **(1) failing cases**; once those are clear, **(2) passing cases are run again until each has 10 runs, and the flaky ones are fixed**; improvement work (rewrites, fillers) uses what is left. A skipped case is not finished: re-run it, and if it skips again find what it waits for and record that. **Update 2026-12-23:** the loops take failing, then skipped, then never-run, then passing cases with the fewest passes among their last 10 runs first; a case whose last 10 runs all passed is not re-run automatically, only on request.

Rules and enforcement: `docs/EXECUTION-PRIORITY.md`, `apps/api/src/priority.ts` (the claim order), `tests/priority.test.ts`. Callers set `metadata.priority_tier` (0, 1, 2 or 3) on the runs they queue.

## Jira worker: takes KAN issues on its own, never merges (standing instruction)

The Jira worker (`apps/jira-worker/`, operating notes `docs/JIRA-WORKER.md`) takes Sand Bench KAN issues, builds and proves them, and closes them only when a code check passes. **Owner decision, 2026-12-28:** it takes any open KAN issue on its own whenever the engine's workers are idle (it asks `GET /api/v1/workers/allocation` before each new issue); `worker-go` is no longer needed. Three rules hold for every agent here:
- The test cases its commits and PRs add or change follow the plain-language test-case rule above (`.github/skills/plain-language-test-cases/SKILL.md`, `.github/skills/test-case-lifecycle/SKILL.md`).
- It never merges, force-pushes or uses `--admin`: its PRs wait for Sand Bench's merge agent and `scripts/pr-merger/poll.mjs`.
- No agent adds the `worker-go` label (the worker's code refuses to); the worker no longer waits for it.
