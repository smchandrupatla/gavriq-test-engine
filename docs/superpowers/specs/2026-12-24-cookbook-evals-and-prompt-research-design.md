# Claude cookbook patterns, prompt evals and an autoresearch loop for prompts: design

Written 2026-12-24. The owner asked to "integrate Claude cookbooks for our implementation", then to "adapt
https://github.com/karpathy/autoresearch", and approved this direction: build eval sets for the engine's Claude prompts,
run an autoresearch-style keep-or-revert loop that improves a prompt against that eval, add prompt caching where it
applies, and write one page that maps cookbook recipes to the code that uses them.

## Why
The engine asks Claude for four things: the Quality Insights review (`apps/api/src/insights/analyst.ts`), the diagnosis of
one failed case (`apps/api/src/gpw-diagnosis.ts`), a source change suggestion (`apps/worker/src/gpw-change.ts`) and test
case rewrites by the fixer agent (`apps/fixer-agent/src/agent.ts`). Nothing measures whether a change to one of those
prompts, or a change of model, makes the result better or worse. The Claude cookbooks' "building evals" recipe and the
autoresearch loop (edit one file, run a fixed check, keep the change only if one number improves, log every attempt)
together answer that: an eval gives the number, the loop spends the number.

The test cases themselves already have an autoresearch-shaped loop (`scripts/quality-loop.mjs`: rewrite, gate, run three
times, keep or put back). This work does not touch it; it points the same idea at the prompts that loop depends on.

## What the data says (checked 2026-12-24 on the local stack)
- `test_engine.quality_insights`: 21 reviews over 2 applications, all written by the built-in rules. The engine container's
  `ANTHROPIC_API_KEY` is empty, so Claude has never written a review here. Snapshots average about 36,000 characters.
- `test_engine.gpw_reviews`: about 40,000 rows, none with a diagnosis (`GPW_DIAGNOSIS=off`).
- `test_engine.fix_proposals` with `rationale_inputs.source = 'quality_review'`: about 430 rows (applied 273, rejected 54,
  no_change 99, focus checkpoints, atomicity or stability), each with `before_source`. These come from the fixer's quality
  prompt, which runs every day through `claude -p` on the host.
- So the fixer quality prompt is the one with real traffic and real history, and it can be scored offline by the existing
  mechanical gate (`gateRewrite`, `gateStability` in `apps/api/src/catalog/`). It is the loop's first target.

## Goals, non-goals, anti-goals
- Goals
  - One command scores a prompt on a fixed set of real inputs and prints the score and what the run cost.
  - A loop that, given a target and a spending limit, proposes one prompt edit at a time, keeps it only if the score
    improves beyond noise, logs every attempt, and leaves a branch with the kept edits for review.
  - Prompt caching on the engine's API calls, verified through the cache usage counts.
  - `docs/CLAUDE-COOKBOOK-PATTERNS.md`: each cookbook recipe that applies here, the file that applies it, and the ones
    that do not apply and why.
- Non-goals
  - Changing `scripts/quality-loop.mjs`, the fixer's apply/revert/PR path, the Jira worker or any `claude -p` call that
    already works.
  - Turning on the AI analyst or diagnosis in the engine (that is the owner's call: it needs a key in `.env`).
  - Vendoring the cookbook repository (Python notebooks; this code base is TypeScript).
  - Batched diagnoses: dropped. A diagnosis runs only when someone clicks it and waits (`routes/gpw.ts`), so there is no
    backlog for the Batches API to work through.
- Anti-goals (a failure even if it "works")
  - A prompt that scores higher by inventing expectations: values, selectors, routes or messages the case never contained.
  - A loop that edits the scorer, the eval inputs, or any file other than its one target.
  - Spending past the limit, or running unattended with no limit.
  - A loop that merges, force-pushes or touches `main`.
  - Taking capacity from the fixer agents and quality loop that run in parallel on the same `claude` login.

## Approaches considered
1. **Autoresearch as written: one Claude session drives everything** (edits, runs the eval, decides keep or revert, git
   reset), steered by `program.md`, told never to stop. Rejected: nothing enforces "only this file", the spending limit
   or "never edit the scorer"; a long session's own context fills up; and the decision the loop exists for (keep or
   revert) would be the model's word rather than a number.
2. **A driver script that owns the loop, with Claude proposing one edit per round (chosen).** The script does what must
   be exact (git, running the eval, comparing, reverting, the budget, the log); each round is one fresh `claude -p` call
   that sees `program.md`, the target file, the results so far and examples of what went wrong, and answers with one
   edit. This is how `quality-loop.mjs` already works, and it keeps autoresearch's shape: one editable file, a fixed
   check, keep only on improvement, baseline first, `results.tsv`.
3. **A prompt-optimisation library (DSPy and similar).** Rejected: Python, a new dependency stack, and it optimises over
   its own prompt templates rather than the plain TypeScript prompt builders this code has.

## Design

### 1. Prompt text moves into one file per target
The loop may edit exactly one file per target, so the prompt text that is now inline has to live alone in a file:
- `apps/fixer-agent/src/prompts/quality.ts`: `buildQualityPrompt` and `buildStabilityPrompt` move here unchanged
  (target `fixer-quality`). `agent.ts` imports them. Behaviour is byte-for-byte the same, proven by a test that renders
  the prompt for stored claims before and after the move.
- `apps/api/src/insights/prompt.ts`: the `SYSTEM` text of the analyst moves here (target `insights-review`).
- Diagnosis and change suggestion keep their prompts where they are; they get no eval in this round (no traffic, no data).

### 2. Eval sets under `evals/`
Each eval is a folder: `evals/<target>/cases.jsonl` (inputs, committed), `evals/<target>/scorer.ts` (fixed), and a
`README.md` saying where the inputs came from and how scoring works. Run outputs go to `evals/runs/` (git-ignored).

- **Export:** `scripts/evals/export.mjs <target>` reads the engine database (through the engine container, as other
  scripts do) and writes `cases.jsonl`. Each line holds what the prompt builder needs and nothing secret:
  - `fixer-quality`: `case_key`, `source_file`, `before_source`, the whole `rationale_inputs`, the historical `status`
    and `reason`, and the label (see Scoring). `max_diff_lines` is not stored on proposals, so the eval uses the current
    `fixerDiffCap()`. Latest labelled proposal per case key and focus (about 350 on 2026-12-24); cases whose source
    contains a credential pattern are left out.
  - `insights-review`: the stored `snapshot` and the previous review in the `PreviousReview` shape, per version.
- **Split:** by a hash of the case key (or application key and version): 70% `dev`, 30% `holdout`. Fixed in the file.
  The loop decides only on `dev`; `holdout` is run at the baseline and on the final kept prompt, and is the headline.
- **Round size:** the loop scores a fixed sample of 40 `dev` cases and 40 `holdout` cases, drawn once per run by the
  same hash and balanced by label and focus, so one round is 40 generation calls (about 20 minutes at concurrency 2)
  rather than the whole split. The runner can score the full split on request (`--limit all`).
- **Model call:** one helper, `scripts/evals/model.mjs`, used by the runner and the loop.
  - Without a key it calls `claude -p --output-format json` the way the fixer does: prompt on stdin,
    `resolveClaudeBin`, and no `--model`, so the eval uses the same model the production fixer gets. It records the
    model the CLI reports for each call and returns the text and `total_cost_usd`.
  - With `ANTHROPIC_API_KEY` set it uses the Anthropic SDK and the fixer's `TEST_IMPROVEMENT_MODEL` (default
    `claude-opus-5-5`), and works the cost out from usage.
  - `--concurrency` defaults to 2.
- **Budget:** on the `claude -p` path `total_cost_usd` is the CLI's estimate of what the calls would cost at API prices,
  not money spent. It is used as a stand-in for how much of the shared login the loop has used. With a key it is real
  money. The loop's output says which one it is.
- **Scoring `fixer-quality`** (per case, then the mean). History is the only ground truth, so each case carries a label
  taken from what really happened to the rewrite proposed for it (builder check, settled 2026-12-24):

  | Label (from history) | `NO_CHANGE` | Rewrite that passes the gate | Rewrite that fails the gate or does not parse |
  |---|---|---|---|
  | `improve`: applied, i.e. a rewrite survived three real runs | 0.25 | 1 | 0 |
  | `either`: the model declined (`no_change`), except the load-only stability case below | 1 | 0.75 | 0 |
  | `hold`: a rewrite was put back because a real run failed on it or it got slower, or a stability case that ended `no_change` when its stored evidence says every failure was the machine being busy (`flaky.loadOnly`, which the prompt says must get `NO_CHANGE`) | 1 | 0.5 | 0 |

  Rejections for reasons outside the rewrite (the loop was stopped or restarted, "no result in N minutes", "check
  unavailable", "not queued", diff-cap refusals) carry no label and are left out of the eval. On 2026-12-24 these were
  most of the 54 rejections.
  - The output is parsed with the fixer's own `extractLiteral` (moved to an importable module).
  - The gate is `gateRewrite`, or `gateStability` for the stability focus, with the case's stored stats (`p50_ms` and
    the rest of `rationale_inputs`).
  - Before the gate, the reply passes the fixer's own pre-post checks (`checkCaseLiteral`, the diff cap); failing either
    scores 0.
  - **Invented expectations:** a gate-passing rewrite loses 0.25, floored at 0.1, for each *expected value* it adds that
    is not in `before_source` nor in the rewrite that survived three real runs (`proven_after`, on `improve` cases).
    Expected values are string values under `equals`, `contains`, `matches`, `expected_text`,
    `expected_body_contains`, `expect_headers` values, `selector`, `url` and `path` of a request; a templated value
    counts by its fixed parts. *(Amended at the final review, 2026-12-24: a replay of the proven rewrites scored 0.57,
    so the scorer was penalising what real runs had proven; texts a reply must not contain are no longer counted.)* Field paths (`expect_json` `path`), object keys, action names, `save` variable names and the plain-language
    wording (description, expected, objective, the CHANGES line) are not counted, so adding checkpoints is not punished.
    A value that only occurs elsewhere in the catalogue still counts: the prompt tells the model to use only what the
    case contains.
  - Reported with the score: score per label, gate pass rate, mean quality-score gain, invented-value count, cost, and
    the five worst cases with the reason, which the loop shows Claude as "what went wrong".
- **`insights-review` scope this round:** the eval and the `prompt.ts` move only; it is not a loop target yet. With 21
  snapshots the holdout is about 6, too few for a keep-or-revert decision. It runs only with `ANTHROPIC_API_KEY` set:
  production calls the SDK with structured output and a separate system prompt, and a `claude -p` imitation would
  mostly measure JSON formatting. Without a key it says so and exits.
- **Scoring `insights-review`:** the output must parse as `AnalysisSchema` (else 0). Grounding (half the score): the
  share of case keys and environment keys cited that exist in the snapshot, and of numbers in `evidence` that appear in
  the snapshot. Usefulness (half): a grader call (`claude-opus-5-5`, fixed rubric in `evals/insights-review/rubric.md`,
  structured 1-5 marks on five criteria taken from the analyst's own system prompt), normalised to 0-1.
- **Runner:** `node scripts/evals/run.mjs <target> --split dev|holdout [--limit N] [--prompt-file path]` prints one
  summary line (`score`, `cost_usd`, `n`) and writes the full per-case result to `evals/runs/<target>-<timestamp>.json`.

### 3. The loop: `scripts/prompt-research.mjs` and `evals/program.md`
- Start: `node scripts/prompt-research.mjs <target> --budget-usd <n> [--max-rounds n] [--tag dec24]`. `--budget-usd` is
  required; the only target this round is `fixer-quality`. It fetches and creates a worktree on
  `prompt-research/<target>-<tag>` from `origin/main`, never local `main`: on 2026-12-24 local `main` holds 14 commits that
  are not on GitHub, and a branch from it would carry them into the PR. It refuses if the branch exists or if the target
  file is not on `origin/main` (so the loop cannot run until this work is merged). It writes
  `results.tsv` there (untracked) with the header `commit	score	cost_usd	status	description`.
- Baseline: the unchanged prompt is scored on `dev` twice; the spread between the two runs, or one case's worth of score
  if larger, is the noise margin. Holdout is scored once at the baseline.
- Each round:
  1. One `claude -p` call with `evals/program.md`, the target file, the last 20 lines of `results.tsv`, and the worst
     cases of the current best run. It answers with one edit as JSON `{description, before, after}` (unique match in the
     target file, as `gpw-change.ts` does).
  2. The driver applies it to the target file only, refuses anything else, runs the repo's type check for that file and
     the prompt-render test, and commits.
  3. Scores `dev`. Kept when score exceeds the best by more than the margin; otherwise `git reset --hard` to the best
     commit. A crash or a type error is logged as `crash` and reset. So is a round whose eval lost more than one call
     in ten: it did not measure the prompt.
  4. Appends `commit, score, cost_usd, keep|discard|crash, description` to `results.tsv`; the final holdout adds a
     `holdout` row (or `crash`) before any pull request.
- Stops when the next round's expected cost (the largest round so far, never less than one dev run) plus the final
  holdout would pass the budget, at `--max-rounds`, or on Ctrl-C. Each baseline eval also starts only if the budget can
  pay for it. It stops at once when the baseline lost more than one call in ten (`unmeasured`) or when an eval reports
  no cost for replies it got (`no-cost`): the spending limit cannot see that eval. Then it scores `holdout` on the
  best commit and prints baseline vs best on both splits. *(Amended at the final review, 2026-12-24: a mean round cost
  let one long proposal overspend.)*
- "Holdout improved" means the best commit beats the baseline holdout score by more than the noise margin. Only then
  does it push the branch and open a pull request with the table and the kept edits; otherwise it leaves the branch
  local and says so. It never merges, never force-pushes, never adds `worker-go`.
- PR merge (owner, 2026-12-24: drafts): the loop opens its pull request as a **draft**. `scripts/pr-merger/poll.mjs`
  merges any open PR that is not a draft and has no hold label once its checks pass, so a draft is what keeps a
  model-written prompt edit from reaching the live fixer before the owner has read it and its score table. The owner
  marks it ready when satisfied.
- `evals/program.md` is the owner's file (as in autoresearch): what the target prompt is for, the anti-goals above in
  plain words, "one focused edit per round", "simplicity breaks ties: an edit that adds a paragraph for a tiny gain is
  not worth it", and "never ask to continue".
- Load: the loop runs one round at a time (one generation call per eval case, bounded by `--concurrency`), so it does
  not compete heavily with the fixer agents on the same login. It prints a warning if the quality loop is running.

### 4. Prompt caching (cookbook: prompt caching)
- Fixer API path (`runClaude` when `ANTHROPIC_API_KEY` is set): the fixed rules go in `system` with `cache_control`, the
  case in the user message. Built by splitting the prompt at `CASE KEY:`, so the `claude -p` path is unchanged.
- Analyst: `system` as a text block with `cache_control` (the snapshot varies, the system text does not; with guidance
  appended it is still stable per application).
- Verified by a unit test of the request shape and, when a key is present, by `cache_read_input_tokens` on a second call
  logged in `usage`. Today no key is set, so this has no effect until the owner adds one; the doc says so.

### 5. `docs/CLAUDE-COOKBOOK-PATTERNS.md`
A table: recipe, what it is for, where it is used here (file), or why it is not used. Covers building evals, prompt
caching, structured JSON output (already: `betaZodOutputFormat`), classification (failure classifier is rules-based;
noted), sub-agents with a cheaper model (not used; noted), batch processing (why not), citations (not used), the
autoresearch loop, and the agent patterns (evaluator-optimizer is what the quality gate does). Linked from
`docs/TEST-IMPROVEMENT-AGENT.md` and `docs/QUALITY-INSIGHTS.md`.

## Tests
- Prompt-render equality for the moved prompts (fixture claims from `cases.jsonl`).
- Scorers: fixed model outputs (good rewrite, invented literal, removed step, NO_CHANGE, unparsable) give the expected
  scores; grounding counts on a small snapshot.
- Split is stable and disjoint.
- Loop driver with a fake model and a fake scorer: baseline then keep then discard then crash, `results.tsv` rows, reset
  restores the best file, edits outside the target are refused, the budget stops it, no push when holdout did not improve.
- Caching request shape for the fixer API path and the analyst.
All with `npx tsx --test` on the host; no test calls a real model.

## Left to the builder
- Exact module boundaries for the shared helpers (`extractLiteral`, the model helper) as long as the fixer keeps working
  unchanged.
- The rubric wording, within the five criteria named above.
- How the export reaches the database (through `docker exec` into the engine container, as the data check above did).
