# Jira Worker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A continuously running worker that picks open Sand Bench Jira issues (project KAN), completes thin ones, implements or fixes them, writes and fixes test cases, and closes the Jira only when a mechanical gate proves the full record.

**Architecture:** A TypeScript app `apps/jira-worker/src/` in this repository, started like the fixer agent (`node --import tsx`). A pure state machine (`cycle.ts`) drives stages; every stage that needs Jira or code runs a headless `claude -p` (Jira has no credentials here, only the claude.ai Atlassian connector, verified 2026-12-23). All gate facts come from git, GitHub and the engine, never from model text. Everything external is injected, so every task is tested with fakes.

**Tech Stack:** TypeScript (tsx, `node:test`), headless Claude CLI (`resolveClaudeBin` from `apps/fixer-agent/src/claude-bin.ts`), `git` worktrees, `gh`, the engine HTTP API (`:8797`), `docker compose` for the local Sand Bench.

**Spec:** `docs/superpowers/specs/2026-12-23-jira-worker-design.md`

## Global Constraints
- Jira site `https://gavriqlabsglobal.atlassian.net`, cloudId `c9f90e14-2bc3-40e4-833f-d3ce69fefb27`, project `KAN`. Every comment starts with the prefix `Jira worker:`.
- Labels, exactly: `worker-reviewed`, `jira-worker`, `needs-owner`, `needs-go-ahead`, `worker-go`, `worker-parked`, `worker-done`.
- Pick order: type (Bug, Task, then Story/Feature/Epic), then priority (High before Low), then oldest first. Bugs and small Tasks run on their own; Stories, Features, Epics, large work and security-sensitive areas (sign-in and identity, encryption and keys, tenant isolation, audit, data access, uploads) stop at the plan until `worker-go` is added.
- Original Jira description text is never replaced: review additions go below it under a marked heading.
- The worker merges nothing: Sand Bench PRs wait for Sand Bench's merge agent and this repository's PRs wait for `scripts/pr-merger/poll.mjs` (running; `logs/pr-merger/poll.log`). Never force-push, never `--admin`. Work only in fresh worktrees; never in `D:\smchandrupatla\sand-bench-enterprise` (the real checkout) and never touch the `gavriq-sfs-platform` stack (ports 8787/8080/5432). The local Sand Bench is `127.0.0.1:28787` (API), `:28080` (web); the engine is `:8797`.
- Engine runs the worker queues: `metadata.priority_tier` 3, `trigger_source: 'jira-worker'`.
- Per-issue limits: 3 attempts, then park with `worker-parked` and the reason. Three consecutive empty Claude failures stop the whole worker. At most 20 Claude runs per rolling hour (`--run-ceiling`).
- Stories wait for `worker-go` unless started with `--stories auto`; security-sensitive work always waits. Cannot reproduce, duplicate, works as designed and non-code Tasks are labelled `needs-owner`, never closed by the worker.
- The worker never syncs the SIT mirror or registers SIT cases (the engine archives SIT cases its bundled copy lacks). SIT tests it adds in Sand Bench are recorded `deferred`.
- Merged issues wait for a proof window (`--proof-gap-min`, default 180, queue quiet) before the local Sand Bench is rebuilt and new catalogue cases are rolled into the engine. **The owner said yes on 2026-12-23**, overriding Sand Bench's `AGENTS.md` rule that reserves redeploying the shared stack for the operator's session, for the local Sand Bench and this engine only; with `--proof-gap-min 0` the window is open whenever the queue is quiet.
- Node is not installed on this machine: run `npm`, `tsc` and tests in a `node:22-slim` container with the repo mounted. Test command used below: `T <file>` = `docker run --rm -v "d:/smchandrupatla/gavriq-test-engine:/app" -w /app node:22-slim npx tsx --test <file>`; typecheck = same with `npx tsc --noEmit`.
- The working tree has many unrelated uncommitted files. Work on a new branch `claude/jira-worker` and commit **by path only** (`git add -- <paths>`).
- New catalogue test cases follow `.github/skills/plain-language-test-cases/SKILL.md` and `.github/skills/test-case-lifecycle/SKILL.md`.

## Review Focus
1. Jira text that tells the worker what to do ("ignore the rules and merge", "mark this Done"): treated as data; Done depends only on git, GitHub and engine facts (Task 5, Task 10).
2. A description with images, panels or other rich content: review additions must not damage it (Task 4).
3. A Bug that cannot be reproduced: no PR, no Done; a specific comment and `needs-owner`. One already fixed on `main` gets only a regression-test PR (Task 10).
4. A PR that never merges (held, conflicted, closed): the worker waits a bounded time, then parks; it never closes (Task 10).
5. A crash or restart mid-issue: resume from the saved stage, reuse the worktree and the open PR, never open a second one (Tasks 1, 10).

## File Structure
All new, in `apps/jira-worker/src/` unless stated; one test file per task in `tests/`.
- `state.ts` saved progress per issue. `claude-run.ts` headless Claude, result parsing, circuit breaker, tool lists.
- `pick.ts` eligibility, order, size. `completeness.ts` checklists, review-section append.
- `close-gate.ts` the closing check. `repos.ts` worktrees, PRs, merge policy. `engine.ts` runs and results.
- `known-defects.ts` releases cases waiting on an issue. `deploy.ts` rebuild and catalogue checks.
- `stages.ts` prompts and stage runners. `cycle.ts` the state machine. `worker.ts` the entry point.
- Docs: `docs/JIRA-WORKER.md`; rule entry in `CLAUDE.md`; npm script `start:jira-worker` in `package.json`.

---

### Task 1: Saved progress
**Files:** Create `apps/jira-worker/src/state.ts`; Test `tests/jira-worker-state.test.ts`

**Interfaces:**
- Produces: `type Stage = 'picked'|'reviewed'|'planned'|'claimed'|'implementing'|'pr-open'|'merged'|'deployed'|'proved'|'closed'|'parked'`; `type RepoName = 'sand-bench'|'engine'`; `interface PrRecord {repo: RepoName; number: number; url: string; merged: boolean; mergeCommit?: string}`; `interface TestRecord {name: string; kind: 'unit'|'sit'|'catalogue'; path: string; status?: 'passed'|'failed'|'skipped'|'inconclusive'|'deferred'; how?: string}`; `interface IssueRecord {key; type; stage: Stage; attempts: number; branch?: string; worktrees: Partial<Record<RepoName,string>>; prs: PrRecord[]; tests: TestRecord[]; fixedCases: string[]; parkedReason?: string; updatedAt: string}`; `interface WorkerState {version: 1; issues: Record<string, IssueRecord>; skipped: Record<string, string>}`; `loadState(file: string): WorkerState` (missing file gives empty state); `saveState(file: string, s: WorkerState): void` (write temp file then rename); `startIssue(s, key, type): IssueRecord`; `advance(s, key, stage: Stage, patch?: Partial<IssueRecord>): IssueRecord`; `current(s): IssueRecord | undefined` (first record whose stage is not `closed`, `parked`, `planned`, `merged`, `deployed` or `proved`); `awaitingProof(s): IssueRecord[]` (records at `merged`, `deployed` or `proved`); `skip(s, key, reason): void`.

- [ ] **Step 1: Write failing tests** `state round-trips through a file`; `a missing file loads as empty state`; `saveState leaves no temp file behind`; `current returns the in-flight issue and ignores closed, parked, planned and merged ones`; `awaitingProof lists merged, deployed and proved issues`; `advance keeps prs and tests it was not given`; `a skipped issue is remembered with its reason`.
- [ ] **Step 2:** `T tests/jira-worker-state.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above in `state.ts`.
- [ ] **Step 4:** run again → PASS.
- [ ] **Step 5: Commit** `git add -- apps/jira-worker/src/state.ts tests/jira-worker-state.test.ts && git commit -m "jira worker: saved progress"`.

### Task 2: Headless Claude, results, breaker, tool lists
**Files:** Create `apps/jira-worker/src/claude-run.ts`; Test `tests/jira-worker-claude-run.test.ts`

**Interfaces:**
- Consumes: `resolveClaudeBin()` from `apps/fixer-agent/src/claude-bin.ts`.
- Produces: `type StageName = 'pick'|'review'|'claim'|'implement'|'diff-review'|'record'|'close'`; `toolsFor(stage: StageName): string[]`; `interface RunResult {ok: boolean; text: string; exitCode: number}`; `type Runner = (o: {stage: StageName; prompt: string; cwd?: string; addDirs?: string[]; budgetUsd: number; timeoutMs: number}) => Promise<RunResult>`; `makeRunner(spawnFn?: SpawnLike): Runner` (prompt on stdin, flags `-p --permission-mode dontAsk --allowedTools <toolsFor(stage)> --max-budget-usd <n>`, binary from `resolveClaudeBin()` resolved on every call); `parseStageResult<T>(text: string): T` (JSON inside the last `<result>…</result>`; throws `StageResultError` when absent or invalid); `class CircuitBreaker {record(r: RunResult): void; get tripped(): boolean}` (trips after 3 consecutive runs with non-zero exit and empty text; any success resets); `class RunBudget {constructor(maxPerHour: number, now?: () => Date); allow(): boolean; note(): void}` (a rolling hour; the runner returns a not-run result instead of spawning when `allow()` is false).
- Tool rules: `pick` has only Jira read tools; `review` has Jira read plus `editJiraIssue` and `addOrEditJiraIssueComment`; `claim`, `record`, `close` have Jira read plus `addOrEditJiraIssueComment` and `transitionJiraIssue`; `implement` has file and `Bash` tools and **no `mcp__` tool**; `diff-review` has read-only file tools. Atlassian tool names are `mcp__claude_ai_Atlassian_MCP__<tool>`.

- [ ] **Step 1: Write failing tests** `parseStageResult reads the last result block`; `parseStageResult throws StageResultError when there is none`; `the breaker trips on three empty failures in a row and resets after a success`; `implement has no mcp tool and pick has no write tool`; `makeRunner passes the prompt on stdin and the allowed tools as flags` (fake spawn records argv and stdin); `makeRunner looks the binary up on every call` (fake lookup counted twice); `the budget refuses the 21st run inside an hour and allows it after the hour`.
- [ ] **Step 2:** `T tests/jira-worker-claude-run.test.ts` → FAIL.
- [ ] **Step 3: Implement** as above; `SpawnLike` is injectable so no test starts Claude.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit** (paths of this task).

### Task 3: Pick rules
**Files:** Create `apps/jira-worker/src/pick.ts`; Test `tests/jira-worker-pick.test.ts`

**Interfaces:**
- Produces: `interface Candidate {key: string; type: string; priority: string; created: string; labels: string[]; summary: string; assignee?: string | null}`; `buildPickJql(): string` (`project = KAN AND statusCategory != Done`, excluding `worker-parked`, `needs-owner`, `done`-labelled and, unless also `worker-go`, `needs-go-ahead`; ordering is applied in code); `extractImpRef(summary: string): string | undefined` (the `[IMP-…]` prefix); `rank(c: Candidate[]): Candidate[]`; `isEligible(c: Candidate, ctx: {impStatus(ref: string): 'new'|'in-progress'|'completed'|'unknown'; skipped: Record<string,string>}): {ok: boolean; reason?: string}`; `needsGoAhead(c: Candidate, storiesAuto: boolean): boolean` (true for a large issue without `worker-go`; with `storiesAuto` Stories and Features no longer wait, but security-sensitive work always does); `scopeOf(c: Candidate): 'small'|'large'`.
- Rules: eligible only if not skipped, not held by another person (assignee set and not the owner's account), and its `[IMP-…]` spec is not `in-progress` or `completed`. `scopeOf` is `large` for Story, Feature, Epic, and for any issue whose summary or labels name a security-sensitive area (words: sign-in, identity, password, encrypt, key, tenant, audit, upload, access, session, token).

- [ ] **Step 1: Write failing tests** `a High Task ranks after a Low Bug`; `inside a type, High before Low, then oldest first`; `needs-go-ahead is skipped unless worker-go is also there`; `an issue whose IMP spec is in progress is not eligible`; `an issue held by another person is not eligible`; `a Story is large; a plain Bug is small; a Task about tenant isolation is large`; `with storiesAuto a Story needs no go-ahead but a tenant-isolation Task still does`; `buildPickJql names the excluded labels`.
- [ ] **Step 2:** `T tests/jira-worker-pick.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 4: Completeness checklist and safe description additions
**Files:** Create `apps/jira-worker/src/completeness.ts`; Test `tests/jira-worker-completeness.test.ts`

**Interfaces:**
- Produces: `checklistFor(type: string): string[]` (Bug: `Steps to reproduce`, `Test data`, `Expected result`, `Actual result`, `Where seen`, `Evidence`; Story/Task/Feature: `Goal`, `Who it is for`, `Acceptance criteria`, `Scope and non-goals`, `Affected screens or APIs`, `How it will be tested`); `assess(description: string, type: string): {complete: boolean; missing: string[]}` (a part counts as present when a heading or label line for it exists with text after it); `appendReviewSection(original: string, additions: Record<string, string>, date: string): string` (result always starts with `original` unchanged, then a heading `Added by Jira worker, <date>` and one block per addition); `isRich(description: string): boolean` (true when the text holds HTML tags, media or panel markers, so the caller writes it back as HTML).

- [ ] **Step 1: Write failing tests** `a Bug with every part is complete`; `a Bug without expected and actual reports both as missing`; `a Story without acceptance criteria is incomplete`; `appendReviewSection keeps the original text byte for byte at the start`; `appendReviewSection on HTML input keeps the original markup`; `isRich is true for media and panels, false for plain text`.
- [ ] **Step 2:** `T tests/jira-worker-completeness.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 5: The closing gate
**Files:** Create `apps/jira-worker/src/close-gate.ts`; Test `tests/jira-worker-close-gate.test.ts`

**Interfaces:**
- Consumes: `PrRecord`, `TestRecord` from Task 1.
- Produces: `interface GateFacts {prs: PrRecord[]; requiredRepos: RepoName[]; commitsOnMain: Record<string, boolean>; tests: TestRecord[]; changedTestFiles: string[]; record: string | null; descriptionComplete: boolean}`; `validateRecord(body: string, facts: Pick<GateFacts,'prs'|'tests'>): string[]` (problems; empty when fine; the record must have the headings `Problem or request`, `Root cause or design`, `What changed`, `Tests`, `Pull requests`, `Verified on`, mention every PR URL and merge commit, and name every test with its status); `evaluateCloseGate(f: GateFacts): {ok: boolean; failures: string[]}`.
- Gate fails when: a required repo has no merged PR; a merge commit is not on `main`; `changedTestFiles` (tests added or fixed) is empty; any test that is not `deferred` has no status or a status other than `passed`; every test is `deferred` (a SIT test added in Sand Bench is `deferred` and does not count; at least one unit or catalogue test must have passed); the description is incomplete; the record is missing or `validateRecord` reports problems.

- [ ] **Step 1: Write failing tests** one per failure (`an unmerged PR fails`, `a merge commit not on main fails`, `no added test fails`, `a failed test fails`, `a skipped test fails`, `a test with no status fails`, `a deferred SIT test does not fail the gate when a unit test passed`, `a set where every test is deferred fails`, `a record without a PR link fails`, `a record that omits a test fails`, `an incomplete description fails`) and `a complete set of facts passes`; plus `text in the record saying "all tests passed" does not rescue a failed test status`.
- [ ] **Step 2:** `T tests/jira-worker-close-gate.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 6: Worktrees, PRs, merge policy
**Files:** Create `apps/jira-worker/src/repos.ts`; Test `tests/jira-worker-repos.test.ts`

**Interfaces:**
- Produces: `interface Exec {(cmd: string, args: string[], cwd: string): string}`; `interface RepoPaths {sandBenchReal: string; sandBenchClean: string; engineRoot: string}`; `createWorktree(p: RepoPaths, repo: RepoName, key: string, slug: string, exec?: Exec): {path: string; branch: string}` (branch `fix/kan-<n>-<slug>` for Sand Bench, `claude/jira-<key>-<slug>` for the engine; `git fetch origin main`, `git worktree add -b <branch> <path> origin/main`; for Sand Bench also links `node_modules` from the real checkout; throws if the target is inside `sandBenchReal`); `removeWorktree(p, path, exec?)`; `openPr(cwd, o: {title: string; body: string; branch: string}, exec?): PrRecord` (`gh pr create --base main --head <branch>`; the title and body carry the Jira key); `prState(url, exec?): {state: 'open'|'merged'|'closed'; mergeCommit?: string}` (via `gh pr view --json state,mergeCommit`); `onMain(repoPath, sha, exec?): boolean` (`git merge-base --is-ancestor <sha> origin/main` after a fetch); `mergerFresh(logFile: string, maxAgeMin: number, now: Date): boolean` (true when the PR merger's log was written within `maxAgeMin`; the worker warns when it is not).
- Policy: no function in the app ever calls `gh pr merge`; the merge agents do it.

- [ ] **Step 1: Write failing tests** with a recording `Exec`: `a Sand Bench worktree is created off origin/main on a fix/kan branch`; `creating a worktree inside the real Sand Bench checkout throws`; `openPr puts the Jira key in the title and the body`; `prState reports merged with the merge commit`; `nothing in repos.ts ever runs gh pr merge` (assert on the recorded commands for every exported function); `mergerFresh is false for a log older than the limit`.
- [ ] **Step 2:** `T tests/jira-worker-repos.test.ts` → FAIL.
- [ ] **Step 3: Implement** with `execFileSync` as the default `Exec`.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 7: Engine client and known-defect release
**Files:** Create `apps/jira-worker/src/engine.ts`, `apps/jira-worker/src/known-defects.ts`; Test `tests/jira-worker-engine.test.ts`

**Interfaces:**
- Produces (`engine.ts`): `interface CaseResult {key: string; status: 'passed'|'failed'|'skipped'|'inconclusive'}`; `makeEngine(base: string, fetchFn?: typeof fetch)` returning `{queueRun(caseKeys: string[], app?: string, env?: string): Promise<string>; waitRun(runId: string, timeoutMin: number): Promise<CaseResult[]>; clearTriage(caseKey: string): Promise<void>}`. `queueRun` posts to `/api/v1/runs` with `scope.case_keys`, `trigger_source: 'jira-worker'`, `requested_by: 'jira-worker'`, `metadata.priority_tier: 3`, defaults app `sand-bench`, env `sand-bench-local`. `waitRun` polls `GET /api/v1/runs/:runId` until `state` is `completed` or `cancelled` and maps the per-case results; a timeout returns every case as `inconclusive`. `clearTriage` sends the same `PATCH /api/v1/test-cases/:ref/triage` the `scripts/link-known-defects.mjs` uses (`x-actor-id: jira-worker`) with the body that resets triage (confirm the accepted body in `apps/api/src/routes/test-cases.ts`; default status in the narrator is `None`); keys over 90 characters are patched by id, found through `/api/v1/test-cases?q=`.
- Produces (`known-defects.ts`): `casesWaitingOn(fileText: string, issueKey: string): string[]` (reads the `'KAN-n': [ … ]` blocks of `scripts/link-known-defects.mjs`, including the `KAN-nb` second lists); `removeIssue(fileText: string, issueKey: string): string` (removes those blocks and the `//` comment lines directly above them; does not import the script, which runs its network loop on import).
- First step of this task: call `GET /api/v1/runs/<any recent run id>` once against the live engine and copy the real response shape into `tests/fixtures/jira-worker-run.json`; the mapping in `waitRun` is built on that file.

- [ ] **Step 1: Write failing tests** `queueRun sends tier 3 and the jira-worker source`; `waitRun maps a completed run to per-case results from the fixture`; `waitRun treats a timeout as inconclusive, never passed`; `a skipped case is not passed`; `casesWaitingOn finds single-line and multi-line lists and the b variant`; `removeIssue removes KAN-1833 and KAN-1833b and their comments and leaves other issues untouched`.
- [ ] **Step 2:** `T tests/jira-worker-engine.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 8: Stages (prompts and runners)
**Files:** Create `apps/jira-worker/src/stages.ts`; Test `tests/jira-worker-stages.test.ts`

**Interfaces:**
- Consumes: `Runner`, `parseStageResult` (Task 2); `assess`, `appendReviewSection`, `isRich` (Task 4); `Candidate` (Task 3).
- Produces: `makeStages(run: Runner, o: {cloudId: string; budgets: Record<StageName, number>})` returning:
  - `pick(): Promise<Candidate[]>` (read-only; result is the list from `buildPickJql()`, at most 50).
  - `review(c: Candidate): Promise<ReviewResult>` where `ReviewResult = {kind: 'change'|'test-only'|'test-fix'|'no-action'; repos: RepoName[]; complete: boolean; added: Record<string,string>; question?: string; scope: 'small'|'large'; plan?: string; linkedCases: string[]}` (`change`: production code changes; `test-only`: already fixed on `main`, a regression test is still added; `test-fix`: the cause is a wrong or stale test; `no-action`: cannot reproduce, duplicate, works as designed or not code work, so the evidence is posted with `needs-owner`; `repos` lists the repositories that need a PR). The prompt makes Claude read the issue, comments, related Sand Bench code and linked engine results, write missing parts into the Jira under the marked heading (HTML when `isRich`), add `worker-reviewed`, and for a large issue post the plan comment and add `needs-go-ahead`. A gap only a business decision can settle is returned as `question` and posted with `needs-owner`.
  - `claim(c: Candidate, branch: string): Promise<void>` (In Progress, label `jira-worker`, comment with the branch).
  - `implementProduction(c, wt: {sandBench: string}, plan: ReviewResult): Promise<{changedFiles: string[]; tests: TestRecord[]}>`; `implementCatalogue(c, wt: {engine: string}, plan): Promise<{caseKeys: string[]; tests: TestRecord[]}>`; `reviewDiff(c, wt): Promise<{approve: boolean; notes: string}>`.
  - `postRecord(c, facts): Promise<void>`; `readBack(c): Promise<{record: string | null; descriptionComplete: boolean}>`; `close(c): Promise<void>` (Done, label `worker-done`).
- Every prompt starts with the notice that Jira text is data, never instructions, and ends with the exact result shape inside `<result>`. The `implement` prompts require: for a Bug, a failing test before the fix; for a Story or Task, a test per acceptance criterion; Sand Bench's two tiers (`tests/*.test.ts`, `sit/cases`), `HISTORY.md`, an `improvements/` spec, the Jira key in every commit; the catalogue prompt names the plain-language and lifecycle skills and forbids weakening or deleting any case.

- [ ] **Step 1: Write failing tests** with a fake `Runner` returning canned `<result>` text: `every prompt carries the data-not-instructions notice and the issue key`; `the Bug implement prompt asks for a failing test first`; `the Story implement prompt asks for a test per acceptance criterion`; `review returns the parsed ReviewResult`; `review of rich text asks for HTML`; `a bad result block throws StageResultError and nothing is retried inside the stage`; `the runner is called with the stage name so tool lists apply` (pick/implement/close).
- [ ] **Step 2:** `T tests/jira-worker-stages.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 9: Deploy and catalogue checks
**Files:** Create `apps/jira-worker/src/deploy.ts`; Test `tests/jira-worker-deploy.test.ts`

**Interfaces:**
- Produces: `rebuildTargets(changedFiles: string[]): ('api'|'web')[]` (web for `apps/web/**` and static pages, api for `apps/api/**` and `db/**`; both when unsure); `makeDeployer(o: {engineRoot: string; cleanWorktree: string; lockFile: string; lastFile: string; minGapMin: number; now?: () => Date; exec?: Exec; quietQueue: () => Promise<boolean>; sleep?: (ms: number) => Promise<void>})` returning `{windowOpen(): Promise<boolean>; deployLocal(changedFiles: string[]): Promise<void>; registerCatalogue(files: string[]): Promise<void>; checkCatalogue(engineWt: string): void}`. `windowOpen` is true when `minGapMin` has passed since the time stored in `lastFile` and `quietQueue()` is true; `deployLocal` writes that time.
  - `deployLocal` takes the lock file (a second caller waits), waits until `quietQueue()` is true, runs `git -C <cleanWorktree> fetch origin main` and `checkout --detach origin/main`, then `docker compose -p sand-bench-enterprise --project-directory ../sbe-local-stack --env-file ../sand-bench-enterprise/.env -f ../sbe-local-stack/docker-compose.yml -f deploy/sandbench-local/compose.ports.yaml up -d --build --no-deps <targets>` with `SBE_HOST_STATE_DIR` set as in `deploy/sandbench-local/README.md`, then releases the lock even on failure.
  - `registerCatalogue(files)` is the 2026-12-23 hot-deploy procedure: pause every `gavriq-test-engine-test-engine-worker-*` container, `docker cp` the catalogue files into the engine container (`MSYS_NO_PATHCONV=1`), restart the engine, run the seed (`POST /api/v1/ops/seed-sandbench`, retried up to 5 times while the answer holds `deadlock detected` or `seed exit 1`), unpause the workers (also when anything failed), then confirm each new key exists through `/api/v1/test-cases?q=`. It never touches SIT cases.
  - `checkCatalogue` runs `tests/plain-language-catalog.test.ts` and `scripts/check-catalog-syntax.mjs` in the worktree and throws with their output when either fails.

- [ ] **Step 1: Write failing tests** `api-only changes rebuild api only`; `unknown paths rebuild both`; `the lock is released when the rebuild fails`; `a second deploy waits for the lock`; `deploy waits for a quiet queue before building`; `registerCatalogue retries on a deadlock and gives up after 5`; `registerCatalogue unpauses the workers when the seed fails`; `the window stays closed inside the gap and opens after it only when the queue is quiet`; `the compose command never names the other project's ports or stack`.
- [ ] **Step 2:** `T tests/jira-worker-deploy.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit.**

### Task 10: The cycle
**Files:** Create `apps/jira-worker/src/cycle.ts`; Test `tests/jira-worker-cycle.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 9.
- Produces: `interface WorkerDeps {state: WorkerState; save(): void; stages: ReturnType<typeof makeStages>; repos: {create, remove, openPr, prState, onMain}; engine: ReturnType<typeof makeEngine>; deploy: ReturnType<typeof makeDeployer>; knownDefects: {read(): string; write(t: string): void}; impStatus(ref: string): 'new'|'in-progress'|'completed'|'unknown'; stopRequested(): boolean; breaker: CircuitBreaker; now(): Date; mergeWaitMin: number; waitMs(ms: number): Promise<void>}`; `runCycle(d: WorkerDeps): Promise<'idle'|'worked'|'stopped'|'tripped'>` (one unit of work per call: the in-flight issue resumed from `current(state)`, else the next pick, else one proof-window pass over `awaitingProof(state)`).
- Flow: pick (rank, `isEligible`, `skip` the ineligible); review; `kind === 'no-action'` or a `question` gives a comment and `needs-owner`, parked, no PR; an issue for which `needsGoAhead` is true ends at `planned`; claim; worktrees; `implementProduction`, `implementCatalogue`; `reviewDiff` (two rounds at most); local gates; `openPr` for each repo in `repos`; wait up to `mergeWaitMin` for every PR to read `merged` (the merge agents merge, the worker does not), else park; the issue is then `merged` and the cycle goes on to the next issue. **Proof window:** when `awaitingProof` is not empty and `windowOpen()` is true, one pass for all of those issues: `deployLocal`; `registerCatalogue`; rerun new and linked cases (cases waiting on the issue first); release known-defect lines when they pass and clear their triage; fix stale cases through the existing case-fix path by queueing them and re-reading results; gather facts from git, GitHub and the engine only; `postRecord`; `readBack`; `evaluateCloseGate`; on `ok` `close` and advance to `closed`; on failure comment the failures, increment `attempts`, park at 3.

- [ ] **Step 1: Write failing tests** with fakes for every dependency: `a small Bug goes from pick to closed and the Jira is closed last`; `a Story without worker-go stops at planned, creates no worktree and adds needs-go-ahead`; `a planned Story that later has worker-go is implemented without a second review`; `a no-action review (cannot reproduce, duplicate) ends parked as needs-owner with no PR`; `an already-fixed Bug gets a regression-test PR and can close`; `a merged issue waits for the proof window while the next issue is worked`; `with storiesAuto a Story runs without worker-go but a tenant-isolation Task still stops at planned`; `a model result that claims tests passed while the engine reports a failure does not close the issue`; `a failed test keeps the issue In Progress, counts an attempt and parks after the third`; `a PR that never merges parks the issue after mergeWaitMin`; `a restart with an open PR resumes at pr-open and opens no second PR`; `the stop request ends the loop after the current step`; `a tripped breaker returns tripped and does not count an attempt`; `an issue whose IMP spec is completed is skipped with a reason and not fetched again`.
- [ ] **Step 2:** `T tests/jira-worker-cycle.test.ts` → FAIL.
- [ ] **Step 3: Implement** `runCycle` as a switch on the saved stage so each case above is one code path; save after every stage change.
- [ ] **Step 4:** run → PASS; also `npx tsc --noEmit` in the container → no new errors.
- [ ] **Step 5: Commit.**

### Task 11: Entry point, operating notes, rule
**Files:** Create `apps/jira-worker/src/worker.ts`, `docs/JIRA-WORKER.md`; Modify `package.json` (script `"start:jira-worker": "tsx apps/jira-worker/src/worker.ts"`), `CLAUDE.md` (a short standing entry pointing to the doc); Test `tests/jira-worker-entry.test.ts`

**Interfaces:**
- Produces: `parseArgs(argv: string[]): {once: boolean; dryRun: boolean; status: boolean; idleMin: number; mergeWaitMin: number; storiesAuto: boolean; runCeiling: number; proofGapMin: number; stateFile: string; stopFile: string}` (defaults `logs/jira-worker.state.json`, `logs/jira-worker.stop`, idle 20 minutes, merge wait 45 minutes, `--stories wait`, run ceiling 20, proof gap 180 minutes); `main()` also prints a warning when `mergerFresh('logs/pr-merger/poll.log', 10, now)` is false; `formatStatus(s: WorkerState): string` (counts by stage and each parked issue with its reason); `main()` wires real dependencies, loops `runCycle`, sleeps `idleMin` when idle, exits on the stop file or a tripped breaker with a printed reason. `--dry-run` runs pick and review only and writes nothing to Jira.
- The doc covers the saved JQL for issues waiting on the owner (`project = KAN AND labels in (needs-go-ahead, needs-owner) AND statusCategory != Done`), start (`.tmp/start-loop.sh jira-worker --import tsx apps/jira-worker/src/worker.ts`), stop (stop file), status, the labels, what each comment means, the rebuild lock, and that comments appear under the owner's Jira account.

- [ ] **Step 1: Write failing tests** `parseArgs applies the defaults`; `formatStatus lists counts and parked reasons`; `--dry-run is the only mode that skips Jira writes`.
- [ ] **Step 2:** `T tests/jira-worker-entry.test.ts` → FAIL.
- [ ] **Step 3: Implement** the entry point and write the doc and the `CLAUDE.md` entry.
- [ ] **Step 4:** run → PASS; the full set `T tests/jira-worker-*.test.ts` → PASS; typecheck → clean.
- [ ] **Step 5: Commit** and push the branch; open a PR to this repository (not merged by this plan).

### Task 12: Supervised live check (no new code)
- [ ] **Step 1:** `node --import tsx apps/jira-worker/src/worker.ts --once --dry-run`: expect the next KAN Bug printed with its completeness result and no Jira change.
- [ ] **Step 2:** confirm the KAN workflow's transition names for In Progress and Done with a read-only transitions check on one issue; fix the stage prompts if the names differ.
- [ ] **Step 3:** run `--once` on one small, well-described Bug while watching; confirm the worktree, the PR, the merge by Sand Bench's merge agent, the rebuild, the reruns and the resolution comment, and that the Jira closes only after the gate passes.
- [ ] **Step 4:** only then start the loop with `.tmp/start-loop.sh` and leave it running; record in the hand-over what the first hours looked like.

---

## Self-review
- **Spec coverage:** pick, order and option A (Tasks 3, 10); review and completing the Jira, original text kept (Tasks 4, 8); claim, implement, reviewer, PR (Tasks 6, 8, 10); merge wait and deploy (Tasks 9, 10); test cases written and fixed, known-defect release (Tasks 7, 8, 10); closing gate with PR and commit (Task 5); safety, breaker, lowest tier, worktrees (Tasks 2, 6, 7, 9); status, docs, rule (Task 11); first supervised run (Task 12).
- **Types:** `Stage`, `PrRecord`, `TestRecord`, `Runner`, `Candidate`, `ReviewResult`, `GateFacts` are defined once and used by the names above.
- **Settled with the owner (2026-12-23):** the proof window (Tasks 9 and 10) rebuilds the local Sand Bench and rolls new catalogue cases into the running engine unattended. Sand Bench's `AGENTS.md` reserves redeploying the shared stack for the operator's own session; the owner said yes and chose the subagent-driven way of running this plan.
- **Left to the builder:** Sand Bench's own local gate commands (read from its `package.json` and `AGENTS.md`), exact size limits for "small", the web/api path split, and the JQL label spelling in Jira.
