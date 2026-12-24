# insights-review eval

Scores the Quality Insights analyst's system prompt (`apps/api/src/insights/prompt.ts`, sent by
`apps/api/src/insights/analyst.ts`). It is not a target of the prompt-research loop yet: 22 snapshots give a holdout of
about 3, which is too few to decide whether to keep an edit.

## Inputs: `cases.jsonl`

Every ready version in `test_engine.quality_insights`, exported with
`npx tsx scripts/evals/export.ts insights-review` (22 on 2026-12-24, over the applications the local engine reviews).
Each line holds the stored snapshot and the previous review in the `PreviousReview` shape (`reviewOf`), or null for the
first review. The stored reviews were all written by the built-in rules, because the engine's API key is empty, so they
are not used as reference answers.

## Scoring: `scorer.ts`

Points per case are 0.5 × grounding plus 0.5 × usefulness, and 0 when the review does not parse as `AnalysisSchema`.

- **Grounding** is the mean of three shares:
  - the cited case keys that appear in the snapshot;
  - the cited environment keys that appear in the snapshot;
  - the numbers of two or more characters in `findings[].evidence` that appear in the snapshot.

  The case is reported with whatever was not found.
- **Usefulness** is a grader call (`claude-opus-5-5`, structured output, `rubric.md` as its instructions). It marks five
  criteria from 1 to 5, taken from the analyst's own system prompt, and the mean is scaled to the range 0 to 1.

## Running

```
npx tsx scripts/evals/run.ts insights-review --split dev --limit all
```

It needs `ANTHROPIC_API_KEY`: production calls the API with structured output and a separate system prompt, and an
imitation through `claude -p` would mostly measure JSON formatting. Without a key it says so and stops. Every case costs
two API calls: the review, and the grading.
