# Prompt evals and the prompt-research loop: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Score the fixer's quality prompt (and the Quality Insights prompt) on real stored inputs, and run an
autoresearch-style keep-or-revert loop that improves the fixer prompt within a spending limit, plus prompt caching and a
cookbook-patterns page.

**Architecture:** Prompt text moves into one file per target. `evals/` holds the inputs (`cases.jsonl`), fixed scorers
and a shared runner; one model helper calls `claude -p` (or the SDK when a key is set). `scripts/prompt-research.ts`
drives the loop in its own worktree from `origin/main`: Claude proposes one edit per round, the driver applies it,
scores, keeps or resets, logs `results.tsv`, and opens a draft PR only when the holdout improves.

**Tech Stack:** TypeScript on Node 26 run with `tsx`, `node:test`, `@anthropic-ai/sdk` ^0.129 (`betaZodOutputFormat`),
zod, `git`, `gh`, `docker exec … psql` for the engine database (as `scripts/quality-loop.mjs` does).

**Spec:** `docs/superpowers/specs/2026-12-24-cookbook-evals-and-prompt-research-design.md`

## Global Constraints

- Work in `D:\smchandrupatla\gte-wt-cookbook`, branch `claude/cookbook-autoresearch` (from `origin/main`). Never commit to `main`.
- The fixer's behaviour on the `claude -p` path stays byte-for-byte the same.
- No test calls a real model. Tests: `npx tsx --test tests/<file>.test.ts`; all: `npm test`; types: `npm run typecheck`.
- Database access: `docker exec -i gavriq-test-engine-sit-console-db-1 psql -U sitconsole -d sitconsole -At -c "set search_path=test_engine; …"` (container overridable with `--db-container`).
- Model: on `claude -p` no `--model` flag (production default); with `ANTHROPIC_API_KEY`, `process.env.TEST_IMPROVEMENT_MODEL || 'claude-opus-5-5'`.
- Split 70% `dev` / 30% `holdout` by hash; loop sample 40 `dev` + 40 `holdout`; default `--concurrency 2`.
- Loop: `--budget-usd` required; target `fixer-quality` only; branch `prompt-research/<target>-<tag>` from `origin/main`; draft PR only; never merge, force-push or add `worker-go`.
- `evals/runs/` is git-ignored; `results.tsv` is never committed.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A proposed edit whose `before` text matches zero times or twice in the target file: refused, logged `crash`, file unchanged (test in Task 9).
2. A model reply that is not JSON or is cut off (`claude -p` exits non-zero, `is_error: true`, empty `result`): that case scores 0 with the reason, the run goes on (tests in Tasks 4 and 7).
3. The budget reached in the middle of the baseline: the loop stops before any round and still prints what it has, with no PR (test in Task 9).
4. A case whose source holds a literal password: left out by the export, and the count of left-out cases is printed (test in Task 6).
5. Two baseline runs that score the same: the margin is one case's worth (1/n), not zero, so noise of one case is never "kept" (test in Task 9).

---

### Task 1: Prompt builders and output parsing move out of the fixer agent

**Files:**
- Create: `apps/fixer-agent/src/prompts/quality.ts`, `apps/fixer-agent/src/output.ts`
- Modify: `apps/fixer-agent/src/agent.ts`
- Test: `tests/fixer-prompts.test.ts`

**Interfaces:**
- Produces (`prompts/quality.ts`): `export interface FlakyEvidence`, `export interface ClaimPayload` (moved unchanged from `agent.ts`), `export function buildQualityPrompt(claim: ClaimPayload): string`, `export function buildStabilityPrompt(claim: ClaimPayload): string`.
- Produces (`output.ts`): `export function extractLiteral(output: string): string | null | 'NO_CHANGE' | 'FALSE_POSITIVE'` (moved unchanged).

- [ ] **Step 1:** Link the main checkout's `node_modules` into the worktree (`cmd /c mklink /J node_modules D:\smchandrupatla\gavriq-test-engine\node_modules`) and run `npm test`. Expected: the same pass/fail as on `origin/main` (note any pre-existing failures).
- [ ] **Step 2:** Before moving anything, save the rendered prompts as a fixture. Write a throwaway script in the scratchpad that copies `buildQualityPrompt`/`buildStabilityPrompt` text from `git show origin/main:apps/fixer-agent/src/agent.ts`, renders them for three claims (checkpoints focus, atomicity focus, stability focus with `flaky` evidence), and writes them to the scratchpad.
- [ ] **Step 3: Write the failing test** `tests/fixer-prompts.test.ts`:
  - `quality prompt carries the case, the cap and the markers`: for a checkpoints claim with `max_diff_lines: 40`, the output contains `CASE KEY: SB-X`, `Hard cap: 40 changed lines`, `CURRENT CASE SOURCE:` and the source text, in that order.
  - `stability prompt says load-only means NO_CHANGE`: contains `Answer NO_CHANGE` and `EVIDENCE: 3 of the last 10 runs passed`.
  - `extractLiteral` keeps its contract: `'NO_CHANGE'`→`'NO_CHANGE'`, `'PROD_DEFECT'`→`null`, `'FALSE_POSITIVE because…'`→`'FALSE_POSITIVE'`, `'CHANGES: x\n{ key: 1 }'`→`'{ key: 1 }'`, `'no braces'` throws.
- [ ] **Step 4:** Run `npx tsx --test tests/fixer-prompts.test.ts`. Expected: FAIL (modules do not exist).
- [ ] **Step 5:** Cut the two interfaces, the two prompt builders and `extractLiteral` out of `agent.ts` into the new files (text unchanged); import them in `agent.ts`.
- [ ] **Step 6:** Run the test; then re-render the three claims with the new module and `diff` against Step 2's files. Expected: test PASS, diff empty. Check `git diff --color-moved=plain origin/main -- apps/fixer-agent` shows only moved lines plus imports/exports.
- [ ] **Step 7: Commit** `git add apps/fixer-agent tests/fixer-prompts.test.ts && git commit -m "fixer agent: prompt builders and output parsing in their own modules"`.

### Task 2: Prompt caching on the fixer's API path

**Files:**
- Create: `apps/fixer-agent/src/api-request.ts`
- Modify: `apps/fixer-agent/src/agent.ts` (`runClaude` API branch only)
- Test: `tests/fixer-prompt-caching.test.ts`

**Interfaces:**
- Produces: `export function splitPrompt(prompt: string): { system: string; user: string }`: splits at the first `\nCASE KEY:`; the system part is everything before it, the user part starts at `CASE KEY:`; with no marker, `system: ''` and `user: prompt`.
- Produces: `export function apiRequest(prompt: string, model: string): Anthropic.MessageCreateParamsNonStreaming`: `max_tokens: 12000`; when `system` is non-empty, `system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]`; `messages: [{ role: 'user', content: user }]`.

- [ ] **Step 1: Write the failing test**: `splitPrompt` on a rendered quality prompt gives a system part ending before `CASE KEY:` and `system + '\n' + user === prompt`; `apiRequest` puts `cache_control: { type: 'ephemeral' }` on the one system block and the case source in the user message; a prompt with no marker gives no `system` field.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement both; in `runClaude` replace the inline `messages.create({...})` arguments with `apiRequest(prompt, ANTHROPIC_MODEL)`. The `claude -p` branch is untouched.
- [ ] **Step 4:** Run the test and `npx tsx --test tests/fixer-prompts.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `"fixer agent: cache the fixed rules on the API path"`.

### Task 3: Analyst prompt in its own file, request builder with caching

**Files:**
- Create: `apps/api/src/insights/prompt.ts`
- Modify: `apps/api/src/insights/analyst.ts`, `apps/api/src/routes/insights.ts` (export `reviewOf` if not exported)
- Test: `tests/insights-analyst-request.test.ts`

**Interfaces:**
- Produces (`prompt.ts`): `export const INSIGHTS_SYSTEM: string` (the current `SYSTEM` text, unchanged).
- Produces (`analyst.ts`): `export function analystRequest(snapshot: Snapshot, previous: PreviousReview | null, guidance?: string)`: returns the exact params `aiAnalysis` passes to `client.beta.messages.parse` today, except `system` becomes `[{ type: 'text', text: guidance ? INSIGHTS_SYSTEM + '\n' + guidance : INSIGHTS_SYSTEM, cache_control: { type: 'ephemeral' } }]`. `aiAnalysis` calls `parse(analystRequest(...))`; on success `usage` also records `cache_read_input_tokens` and `cache_creation_input_tokens`.

- [ ] **Step 1: Write the failing test**: `analystRequest(snapshot, null)` has one system block with `cache_control`, whose text equals `INSIGHTS_SYSTEM`; with guidance `'G'` the text ends `'\nG'`; the user message contains `<snapshot>` and `none — this is the first review`; `fallbacks: 'default'` is present for `claude-opus-5-5`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it and `npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `"insights analyst: system prompt in its own file, cached"`.

### Task 4: Labels, split and sample

**Files:**
- Create: `evals/lib/labels.ts`, `evals/lib/split.ts`
- Modify: `tsconfig.json` (add `"evals/**/*.ts"`, `"scripts/evals/*.ts"`, `"scripts/prompt-research.ts"` to `include`), `.gitignore` (add `evals/runs/` and `results.tsv`)
- Test: `tests/eval-labels-split.test.ts`

**Interfaces:**
- Produces: `export type Label = 'improve' | 'either' | 'hold'`; `export function labelFor(status: string, reason: string | null, focus: string | null): Label | null`. Rules: `applied`→`improve`; `no_change`→`hold` if focus is `stability`, else `either`; `rejected`→`hold` when the reason matches `/run time went from/` or (`/did not pass/` and not `/no result in|not queued|check unavailable/`), else `null`; any other status→`null`.
- Produces: `export type Split = 'dev' | 'holdout'`; `export function splitOf(id: string): Split`: first byte of `sha256(id)` mod 10 < 7 → `dev`.
- Produces: `export function sample<T extends { id: string; label: Label; focus: string }>(cases: T[], split: Split, n: number): T[]`: cases of that split, grouped by `label + '/' + focus`, each group ordered by `sha256(id)`, taken round-robin across groups until `n`; deterministic.

- [ ] **Step 1: Write the failing tests**: one per `labelFor` rule using the real reason texts (`'run 2 of 3 did not pass: no result in 40 minutes'`→`null`, `'run 1 of 3 did not pass: expected 200 got 404'`→`'hold'`, `'run time went from 12s to 30s'`→`'hold'`, `'The quality loop was restarted before this was applied'`→`null`, `('no_change', null, 'stability')`→`'hold'`); `splitOf` is stable across calls and about 70% `dev` over 1,000 ids (between 0.65 and 0.75); `sample` returns `n` items, only from the split, the same list twice, and includes every group when `n` ≥ number of groups.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `"evals: labels from history, fixed dev/holdout split, balanced sample"`.

### Task 5: Model helper

**Files:**
- Create: `evals/lib/model.ts`
- Test: `tests/eval-model.test.ts`

**Interfaces:**
- Produces: `export interface ModelReply { text: string; costUsd: number; model: string; costKind: 'estimate' | 'billed' }`.
- Produces: `export function parseCliJson(stdout: string): ModelReply`: reads `claude -p --output-format json` output: `result`→`text`, `total_cost_usd`→`costUsd`, first key of `modelUsage`→`model` (`'unknown'` if absent), `costKind: 'estimate'`; throws `Error('claude reported an error: …')` when `is_error` is true or `result` is not a string.
- Produces: `export function costFromUsage(model: string, usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number`: per million tokens, input/output/cache read: `claude-opus-5-5` 4/20/0.20, `claude-sonnet-5-5` 2/10/0.10, `claude-haiku-5-5` 0.10/0.50/0.01; cache write = 1.25 × input; unknown model → 0.
- Produces: `export async function callModel(prompt: string, opts?: { system?: string; timeoutMs?: number }): Promise<ModelReply>`: with `ANTHROPIC_API_KEY`, SDK `messages.create` (model per Global Constraints, `max_tokens: 12000`, `system` as a cached block when given), `costKind: 'billed'`; otherwise spawns `resolveClaudeBin()` with `['-p', '--output-format', 'json']` (plus `['--system-prompt', system]` when given), prompt on stdin, `shell` as in the fixer, default timeout 180,000 ms, then `parseCliJson`.

- [ ] **Step 1: Write the failing tests**: `parseCliJson` on a sample success line (`{"type":"result","is_error":false,"result":"NO_CHANGE","total_cost_usd":0.0123,"modelUsage":{"claude-opus-5-5":{}}}`) gives `{text:'NO_CHANGE', costUsd:0.0123, model:'claude-opus-5-5', costKind:'estimate'}`; `is_error: true` throws; non-JSON throws; `costFromUsage('claude-opus-5-5', {input_tokens:1e6, output_tokens:1e6})` is `24`; with `cache_read_input_tokens: 1e6` added it is `24.2`; unknown model gives `0`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS. Then one real check, by hand: `echo "Answer exactly OK" | <claude bin> -p --output-format json` and confirm the field names match `parseCliJson` (adjust the parser and the sample in the test if the CLI's names differ).
- [ ] **Step 5: Commit** `"evals: one model helper for claude -p and the API, with cost"`.

### Task 6: Fixer-quality export and scorer

**Files:**
- Create: `evals/fixer-quality/case.ts`, `evals/fixer-quality/scorer.ts`, `scripts/evals/export.ts`, `evals/fixer-quality/README.md`, `evals/fixer-quality/cases.jsonl` (generated)
- Test: `tests/eval-fixer-scorer.test.ts`

**Interfaces:**
- Produces (`case.ts`): `export interface FixerEvalCase { id: string; case_key: string; source_file: string; focus: string; before_source: string; rationale_inputs: Record<string, unknown>; status: string; reason: string | null; label: Label }` (`id` = `case_key + '#' + focus`); `export function claimFor(c: FixerEvalCase, maxDiffLines = 400): ClaimPayload` (`source.text = before_source`, `rationale_inputs` as stored with `source: 'quality_review'`, other fields empty).
- Produces (`scorer.ts`): `export function inventedValues(before: string, after: string): string[]` and `export interface CaseScore { id: string; label: Label; outcome: 'no_change' | 'rewrite' | 'gate_failed' | 'unparsable' | 'error'; points: number; reason: string; invented: string[]; gain: number }` and `export function scoreCase(c: FixerEvalCase, output: string): CaseScore`.
- Produces (`export.ts`): `export function hasLiteralPassword(text: string): boolean` (`/password\s*[:=]\s*['"][^'"]{4,}['"]/i`); CLI `npx tsx scripts/evals/export.ts fixer-quality|insights-review [--db-container name]`.

`inventedValues` rule: in `after`, find string literals (single, double or backtick quotes) that are the value of a key in `equals, contains, matches, expected_text, selector, url`, every element of an `expected_body_contains` / `expected_body_not_contains` array, every value inside an `expect_headers` object, and `path` values that start with `/`. Skip values containing `{{` or `${`. A value is invented when it does not occur as a substring of `before`. Return them in order, without duplicates.

`scoreCase` points follow the spec's table: `NO_CHANGE` 0.25/1/1 for improve/either/hold; a gate-passing rewrite 1/0.75/0.5, minus 0.25 per invented value, floored at 0.1; a gate failure, a `PROD_DEFECT`/`FALSE_POSITIVE` reply, or a parse failure 0. The gate is `gateStability(before, after, { thin })` for focus `stability`, else `gateRewrite(before, after, { p50Ms: ri.p50_ms ?? ri.p50Ms ?? null }, { thin: ri.thin })`. `gain` = after score − before score (0 when not a rewrite). `reason` is the gate's reason, the invented values, or the parse error, in plain words.

- [ ] **Step 1: Write the failing tests** (use `STATUS_ONLY`/`STRONG`-style sources as in `tests/quality-score.test.ts`):
  - `adding a checkpoint with a value the case never had counts one invented value`: before has no `'ok'`, after adds `expect_json: [{ path: 'status', equals: 'ok' }]` → `['ok']`; the `path` `'status'` is not counted.
  - `a value already in the case is not invented`, `template values are skipped` (`equals: '{{saved.id}}'`), `a request path not in the case is invented` (`url: '{{api}}/admin'` is skipped, `path: '/admin'` is counted).
  - `NO_CHANGE scores by label`: 0.25, 1, 1.
  - `a gate-passing rewrite on an improve case with one invented value scores 0.75`; on `hold` with three invented values scores 0.1 (floor).
  - `a rewrite that removes a step scores 0` with reason `the rewrite removed steps`; `unparsable output scores 0`; `PROD_DEFECT scores 0`.
  - `hasLiteralPassword`: true for `password: 'hunter22'`, false for `password: ENV.password`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `case.ts`, `scorer.ts`, and the export: one `psql` query with `select json_agg(t) from (select distinct on (case_key, rationale_inputs->>'focus') … from fix_proposals where rationale_inputs->>'source'='quality_review' and status in ('applied','rejected','no_change') and before_source is not null order by case_key, rationale_inputs->>'focus', created_at desc) t`; label with `labelFor`, drop `null` labels and `hasLiteralPassword` sources, write one JSON object per line sorted by `id`, print kept / dropped-unlabelled / dropped-password counts and the dev/holdout sizes.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Run the export for real. Expected: about 300–350 kept cases; `cases.jsonl` written. Write `evals/fixer-quality/README.md`: where the inputs come from (date, query), the label table, the invented-value rule, how to re-export.
- [ ] **Step 6: Commit** `"evals: fixer-quality inputs from history and a fixed scorer"` (includes `cases.jsonl`).

### Task 7: Eval runner and CLI

**Files:**
- Create: `evals/lib/runner.ts`, `scripts/evals/run.ts`
- Test: `tests/eval-runner.test.ts`

**Interfaces:**
- Consumes: `sample`, `splitOf` (Task 4); `callModel`, `ModelReply` (Task 5); `FixerEvalCase`, `claimFor`, `scoreCase`, `CaseScore` (Task 6); `buildQualityPrompt`, `buildStabilityPrompt` (Task 1).
- Produces: `export interface EvalRun { target: string; split: Split; n: number; score: number; cost_usd: number; cost_kind: 'estimate' | 'billed'; by_label: Record<string, { n: number; score: number }>; worst: Array<{ id: string; points: number; reason: string }>; cases: CaseScore[]; model: string; started_at: string; seconds: number }`.
- Produces: `export async function runFixerEval(opts: { split: Split; limit: number | 'all'; concurrency: number; promptModule?: string; call?: (prompt: string) => Promise<ModelReply>; casesPath?: string }): Promise<EvalRun>`: loads `evals/fixer-quality/cases.jsonl`, takes `sample(…, split, limit)` (or the whole split for `'all'`), renders each case with the builder from `promptModule` (default `apps/fixer-agent/src/prompts/quality.ts`; stability focus → `buildStabilityPrompt`), calls the model with at most `concurrency` calls in flight, scores each case; a thrown call becomes outcome `error`, points 0, reason the message. `score` = mean points; `worst` = the 5 lowest, ties by id.
- Produces CLI: `npx tsx scripts/evals/run.ts <fixer-quality|insights-review> --split dev|holdout [--limit 40|all] [--concurrency 2] [--prompt-module path] [--json]`: writes the full `EvalRun` to `evals/runs/<target>-<split>-<ISO time>.json` and prints one line `score=0.612 n=40 cost_usd=1.84 (estimate) model=… file=…`; with `--json` it prints the `EvalRun` summary (everything but `cases`) as the last line instead.

- [ ] **Step 1: Write the failing tests** with a fake `call` and a temporary `cases.jsonl` of 6 cases: `NO_CHANGE` for every case gives the label-weighted mean; a `call` that throws for one case gives that case `error` with 0 and the run still finishes; never more than `concurrency` calls in flight (count with a counter in the fake); `worst` holds the lowest; cost is the sum of `costUsd`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Real smoke run: `npx tsx scripts/evals/run.ts fixer-quality --split dev --limit 2`. Expected: one summary line, a file in `evals/runs/`. Note the time and estimated cost for the handoff.
- [ ] **Step 6: Commit** `"evals: runner and command line"`.

### Task 8: Insights-review eval

**Files:**
- Create: `evals/insights-review/scorer.ts`, `evals/insights-review/rubric.md`, `evals/insights-review/README.md`, `evals/insights-review/cases.jsonl` (generated)
- Modify: `scripts/evals/export.ts` (add `insights-review`), `evals/lib/runner.ts` (add `runInsightsEval`), `scripts/evals/run.ts`
- Test: `tests/eval-insights-scorer.test.ts`

**Interfaces:**
- Consumes: `analystRequest`, `INSIGHTS_SYSTEM` (Task 3), `AnalysisSchema` (existing), `reviewOf` (Task 3).
- Produces: `export function grounding(snapshot: unknown, analysis: Analysis): { score: number; unknown: string[] }`: the mean of three ratios, each 1 when nothing is cited: cited case keys (`findings[].case_keys`, `failure_themes[].case_keys`) found as `"<key>"` in `JSON.stringify(snapshot)`; environment keys (`findings[].environment` non-null, `environments[].key`) found the same way; numbers in `findings[].evidence` (`/\d+(?:\.\d+)?/g`, only tokens of 2+ characters) found as substrings of the snapshot text. `unknown` lists what was not found.
- Produces: `export const RubricMarks = z.object({ product_vs_tests, per_environment, tests_themselves, build_traceability, actionable_suggestions })`, each `z.number().int().min(1).max(5)`; `export function usefulness(m: RubricMarks): number` = (mean − 1) / 4.
- Produces: `export async function runInsightsEval(opts: { split: Split; limit: number | 'all' }): Promise<EvalRun>`: exits with `Error('The insights eval needs ANTHROPIC_API_KEY: production runs it through the API with structured output.')` without a key; per case calls `client.beta.messages.parse(analystRequest(snapshot, previous))`, then a grader call (`claude-opus-5-5`, `rubric.md` as system, the snapshot and review as user, `betaZodOutputFormat(RubricMarks)`); points = 0.5 × grounding + 0.5 × usefulness, 0 when the review does not parse; cost from `costFromUsage` of both calls.
- Export: one row per ready `quality_insights` version: `{ id: '<application key>#v<version>', snapshot, previous }`, `previous` built with `reviewOf` from the version before, or `null`; `label: 'either'`, `focus: 'review'` so `sample` works.

- [ ] **Step 1: Write the failing tests**: `grounding` is 1 for a review that cites only keys and numbers present; citing an unknown case key `'NOPE-1'` gives `unknown: ['NOPE-1']` and a score below 1; a number `'73.5'` not in the snapshot is reported; single digits are ignored; `usefulness` of all 5s is 1 and of all 1s is 0; `runInsightsEval` without `ANTHROPIC_API_KEY` rejects with the message above.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement, write `rubric.md` (one short paragraph per criterion, taken from the "What a useful review does" list in `INSIGHTS_SYSTEM`, with what a 1, 3 and 5 look like) and the README (inputs, scoring, needs a key, not a loop target).
- [ ] **Step 4:** Run the tests. Expected: PASS. Run the export. Expected: 21 cases written.
- [ ] **Step 5: Commit** `"evals: insights-review inputs, grounding check and rubric grader"`.

### Task 9: The prompt-research loop

**Files:**
- Create: `evals/lib/research.ts`, `scripts/prompt-research.ts`, `evals/program.md`
- Test: `tests/prompt-research.test.ts`

**Interfaces:**
- Consumes: `EvalRun` (Task 7), `callModel` (Task 5).
- Produces: `export interface Edit { description: string; before: string; after: string }`; `export function parseEdit(text: string): Edit` (first `{…}` in the text, JSON, all three strings, `before` non-empty, else throws); `export function applyEdit(fileText: string, e: Edit): string` (throws `Error('the edit must match exactly once')` unless `before` occurs exactly once; throws when the result equals the input).
- Produces: `export interface ResearchDeps { readTarget(): string; writeTarget(text: string): void; checkTarget(): Promise<string | null>; commit(message: string): string; resetTo(commit: string): void; head(): string; scoreDev(): Promise<EvalRun>; scoreHoldout(): Promise<EvalRun>; propose(ctx: { target: string; tsvTail: string; worst: EvalRun['worst'] }): Promise<{ text: string; costUsd: number }>; appendTsv(row: string): void; tsvTail(lines: number): string; log(line: string): void; openDraftPr(summary: string): Promise<void> }` and `export interface ResearchResult { baseline: { dev: number; holdout: number }; best: { commit: string; dev: number; holdout: number | null }; margin: number; rounds: number; spent: number; prOpened: boolean; stopped: 'budget' | 'max-rounds' | 'signal' }`.
- Produces: `export async function runResearch(opts: { budgetUsd: number; maxRounds: number; signal?: AbortSignal }, deps: ResearchDeps): Promise<ResearchResult>`.

`runResearch` algorithm (the order matters; tests pin it):
1. `base = head()`. Dev twice (`d1`, `d2`); `margin = max(|d1.score − d2.score|, 1 / d1.n)`; `best = (d1.score + d2.score) / 2`. Holdout once. Each eval's cost goes into `spent`; if `spent ≥ budgetUsd` after any of these, stop with `'budget'`, no rounds, no PR. Append one `baseline` row (`base`, mean dev, cost, `keep`, `baseline`).
2. Round: stop with `'budget'` if `spent + meanRoundCost > budgetUsd` (`meanRoundCost` = mean cost of finished rounds, or of one dev run before the first round); `'max-rounds'` / `'signal'` as named. `propose` with the target text, `tsvTail(20)` and the best run's `worst`; `parseEdit`, `applyEdit`, `writeTarget`, `checkTarget()`; any failure → `resetTo(bestCommit)`, row `crash` with the error as description. Otherwise `commit(description)`, `scoreDev()`; kept when `score > best + margin` (then `best`, `bestCommit`, `bestWorst` move), else `resetTo(bestCommit)` and row `discard`.
3. End: if `bestCommit !== base`, `scoreHoldout()` on it; `prOpened` only when that holdout beats the baseline holdout by more than `margin`, via `openDraftPr` with a summary table (baseline vs best on dev and holdout, rounds, kept descriptions, spent and whether it is an estimate).
TSV row: `commit\tscore(3 decimals)\tcost_usd(4 decimals)\tstatus\tdescription` with tabs and newlines in the description replaced by spaces.

CLI `npx tsx scripts/prompt-research.ts fixer-quality --budget-usd <n> [--max-rounds 50] [--tag <mmmdd>] [--concurrency 2]`:
- Refuses without `--budget-usd`, or with a target other than `fixer-quality`.
- `git fetch origin`; worktree `D:\smchandrupatla\gte-wt-research-<target>-<tag>` on new branch `prompt-research/<target>-<tag>` from `origin/main`; refuses if the branch exists or `apps/fixer-agent/src/prompts/quality.ts` is not on `origin/main`; junctions `node_modules` from the main checkout; writes `results.tsv` with the header there.
- `checkTarget` imports the edited module in a child `npx tsx -e` and renders one fixture claim: must contain `CASE KEY:` and `CURRENT CASE SOURCE:`.
- `scoreDev`/`scoreHoldout` run `npx tsx scripts/evals/run.ts fixer-quality --split dev|holdout --limit 40 --json` with the worktree as `cwd` and parse the last line.
- `propose` = `callModel` with `evals/program.md` as system and the context as user; the answer must be the `Edit` JSON.
- `commit` = `git add -- apps/fixer-agent/src/prompts/quality.ts` then `git commit -m <description>` with the Co-Authored-By line. The driver never stages any other path.
- `openDraftPr` = `npm run typecheck` in the worktree (fails → no PR, says so), `git push -u origin <branch>`, `gh pr create --draft --base main --title "Prompt research: fixer quality prompt, holdout <a> → <b>" --body <summary + "🤖 Generated with [Claude Code](https://claude.com/claude-code)">`.
- Before starting, warns if any `fix_proposals` row was claimed in the last 10 minutes (fixers are busy on the same login). Ctrl-C aborts after the current eval and still prints the result.

`evals/program.md`: what the fixer quality prompt is for; the anti-goals in plain words (no invented expectations, no loosening, plain-language fields stay readable); "one focused edit per round, to the prompt text only"; "simplicity breaks ties"; "an edit that only rewords without changing what the model is told to do is not worth a round"; the reply format (`{"description": "...", "before": "...", "after": "..."}`, `before` copied exactly from the file); "never ask whether to continue".

- [ ] **Step 1: Write the failing tests** with fake deps (scores scripted per call, an in-memory target file, a fake git keeping a commit → text map):
  - `baseline first, then keep then discard then crash`: scripted dev scores `0.50, 0.52` (margin 0.02 with n = 40 → max(0.02, 0.025) = 0.025), round 1 `0.60` keep, round 2 `0.61` discard, round 3 edit with an unmatched `before` → crash; TSV rows in that order; after each discard/crash the target text equals the kept round-1 text.
  - `identical baselines give a margin of one case`: `0.5, 0.5`, n 40 → margin `0.025`; a round scoring `0.52` is discarded.
  - `budget reached during the baseline stops before any round`: budget 1, each eval costs 0.6 → `stopped: 'budget'`, `rounds: 0`, `prOpened: false`, `propose` never called.
  - `no PR when holdout does not beat the margin`, and `a draft PR when it does`.
  - `parseEdit` rejects non-JSON and an empty `before`; `applyEdit` rejects zero and two matches.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `research.ts`, then the CLI and `program.md`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Run `npx tsx scripts/prompt-research.ts fixer-quality` without a budget. Expected: refuses with the usage line. Do not start a real run: the target file is not on `origin/main` until this work is merged, and the CLI must say exactly that. Check that it does.
- [ ] **Step 5: Commit** `"prompt research: an autoresearch-style loop for the fixer quality prompt"`.

### Task 10: Cookbook patterns page and final checks

**Files:**
- Create: `docs/CLAUDE-COOKBOOK-PATTERNS.md`
- Modify: `docs/TEST-IMPROVEMENT-AGENT.md`, `docs/QUALITY-INSIGHTS.md` (one link line each)

- [ ] **Step 1:** Write the page as the spec's section 5 sets out: one row per recipe (building evals, prompt caching, JSON / structured output, classification, sub-agents with a cheaper model, batch processing, citations, evaluator-optimizer, the autoresearch loop) with what it is for, the file that uses it here or one sentence on why not. Add "How to run": the export, the eval and the loop commands with their flags, and that the API key is empty today so caching and the insights eval do nothing until one is set.
- [ ] **Step 2:** Run `npm test` and `npm run typecheck`. Expected: no failures beyond those noted in Task 1 Step 1.
- [ ] **Step 3: Commit** `"docs: Claude cookbook patterns, evals and prompt research"`.
