# Claude cookbook patterns in this engine

This page maps the recipes in Anthropic's Claude cookbooks (github.com/anthropics/claude-cookbooks) and the autoresearch
loop (github.com/karpathy/autoresearch) to the code that applies them here. Where a recipe is not applied, it says why.
The cookbooks are Python notebooks and this engine is TypeScript, so the patterns are carried over and the notebooks are
not copied in.

Design: [docs/superpowers/specs/2026-12-24-cookbook-evals-and-prompt-research-design.md](superpowers/specs/2026-12-24-cookbook-evals-and-prompt-research-design.md)

## Where Claude is called

| What | File | How |
|---|---|---|
| Quality Insights review | `apps/api/src/insights/analyst.ts` (prompt in `insights/prompt.ts`) | API, structured output |
| Diagnosis of one failed case | `apps/api/src/gpw-diagnosis.ts` | API, structured output, on click |
| Source change suggestion | `apps/worker/src/gpw-change.ts` | API, structured output |
| Test case rewrites (fixer agent) | `apps/fixer-agent/src/agent.ts` (quality prompts in `prompts/quality.ts`) | `claude -p` on the host, or the API with a key |
| Jira worker | `apps/jira-worker/src/claude-run.ts` | `claude -p` |

## Recipes

| Recipe | What it is for | Here |
|---|---|---|
| Building evals | Score a prompt or model change on fixed inputs before it ships | `evals/fixer-quality/` (310 past rewrite proposals, labelled by what really happened) and `evals/insights-review/` (22 stored snapshots). The runner is `evals/lib/runner.ts`, used through `scripts/evals/run.ts`. |
| Prompt caching | Pay about a tenth for a prefix that repeats | The fixer's fixed rules become a cached system block (`apps/fixer-agent/src/api-request.ts`). The analyst's system prompt is a cached block too (`analystRequest`), and its usage records the cache reads. Both take effect only on the API path. |
| JSON mode / structured output | Replies that always match a schema | Already used: `betaZodOutputFormat` in the analyst, the diagnosis and the change suggestion. The fixer answers with a case literal that the quality gate checks instead. |
| Classification | Sort inputs into labels with a model | Not used. Failure classification is rules-based (`apps/api/src/classify.ts`, `apps/api/src/classification.ts`). It is cheap, needs no key, and its rules are tested. |
| Sub-agents with a cheaper model | A small model does the reading for a larger one | Not used. No call here reads more than it needs; `claude -p` already uses a Haiku helper for its own housekeeping. |
| Batch processing | Half price for work nobody waits on | Not used. A diagnosis runs when someone clicks it and waits for the answer (`routes/gpw.ts`). Reviews are one per application, so there is no backlog to batch. |
| Citations | Answers that point at the passage they rest on | Not used. The review cites evidence from a JSON snapshot, not a document, and the eval's grounding check covers what citations would. |
| Evaluator-optimizer (agent patterns) | One model writes, a check judges, repeat | This is the quality loop (`scripts/quality-loop.mjs`): the fixer rewrites a case, the gate (`gateRewrite` / `gateStability`) and three real runs judge it, and the rewrite is kept or put back. |
| Autoresearch (karpathy) | An agent edits one file, a fixed check scores it, keep only improvements, log everything | `scripts/prompt-research.ts` with `evals/lib/research.ts`. It edits only `apps/fixer-agent/src/prompts/quality.ts`, takes its rules from `evals/program.md`, scores against the fixed fixer-quality eval and logs to `results.tsv`. Unlike the original, a driver script owns git, the budget and the keep-or-reset decision, and Claude only proposes the edits. |

## How to run

```
# refresh an eval's inputs from the local engine database
npx tsx scripts/evals/export.ts fixer-quality
npx tsx scripts/evals/export.ts insights-review

# score the current prompt (40 balanced cases; --limit all for the whole split)
npx tsx scripts/evals/run.ts fixer-quality --split dev --limit 40
npx tsx scripts/evals/run.ts insights-review --split dev --limit all    # needs ANTHROPIC_API_KEY

# the prompt-research loop: its own worktree from origin/main, draft PR only if the holdout improves
npx tsx scripts/prompt-research.ts fixer-quality --budget-usd 60 --max-rounds 5
```

Things to know before running:

- **Cost.** On the `claude -p` path each fixer-quality case costs about $0.22 at the CLI's list-price estimate, including
  about $0.09 of Claude Code's own context, and takes about 30 seconds.
  - A 40-case round is therefore about $9 and 10 minutes at concurrency 2.
  - The loop's baseline (two dev runs and one holdout run) is about $27 before the first edit.
  - The loop's budget is that estimate. It stands in for how much of the shared login the loop uses, not money spent;
    with `ANTHROPIC_API_KEY` set it is billed money.
- **No API key today.** On 2026-12-24 the engine's `ANTHROPIC_API_KEY` is empty. So the analyst writes nothing (the
  built-in rules write every review), the API-path caching does nothing, and the insights eval refuses to run until a
  key is set.
- **The loop needs this work merged first.** It starts from `origin/main` and refuses to run until its target file and
  eval are there.
- **Its pull requests are drafts.** `scripts/pr-merger/poll.mjs` skips drafts, so a prompt change reaches the live fixer
  only after the owner has read it and marked it ready.
