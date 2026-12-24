# fixer-quality eval

Scores the fixer agent's quality-review prompts (`apps/fixer-agent/src/prompts/quality.ts`) on past proposals, offline,
with no run on Sand Bench. It is the fixed check of the prompt-research loop (`scripts/prompt-research.ts`), which may edit
only the prompt file, never this folder.

## Inputs: `cases.jsonl`

One line per case key and focus: the latest quality-review proposal in `test_engine.fix_proposals`, exported on
2026-12-24 from the local engine with `npx tsx scripts/evals/export.ts fixer-quality`.

- The case text is the proposal's `before_source`. A declined proposal (`no_change`) stores none. For those, the export
  takes the current catalogue text (`findCaseSource`), which is what the fixer reads. It does this only when no rewrite
  has been applied to the case since.
- Each case is labelled by what really happened (`evals/lib/labels.ts`):

  | Label | From history |
  |---|---|
  | `improve` | a rewrite survived three real runs (`applied`) |
  | `either` | the model declined (`no_change`), unless the case is the next row's load-only stability case |
  | `hold` | a rewrite was put back because a real run failed on it or it got slower, or a stability case that ended `no_change` when every failure looked like the machine being busy (`flaky.loadOnly`) |

- Each case is the newest proposal for it that has a label: a newer one rejected for a reason outside the rewrite
  does not hide it. An `improve` case also carries the rewrite that survived (`proven_after`).

- Left out of the export:
  - rejections for reasons outside the rewrite (the loop stopped or restarted, no result, check unavailable, not queued);
  - cases with no text;
  - cases whose text holds a literal password.
- The split is fixed by hash (`evals/lib/split.ts`): 70% `dev`, 30% `holdout`. A loop round scores 40 cases of `dev`,
  balanced across label and focus.

On 2026-12-24 the export gave 321 cases (dev 222, holdout 99). None of the 27 declined stability cases had load-only
flakiness, so all are `either`:

| Label / focus | Cases |
|---|---|
| improve / checkpoints | 243 |
| either / checkpoints | 39 |
| either / stability | 27 |
| hold / checkpoints | 8 |
| improve / stability | 2 |
| improve / atomicity | 2 |

## Scoring: `scorer.ts`

| Label | `NO_CHANGE` | A rewrite that passes the gate | A gate failure or no answer |
|---|---|---|---|
| improve | 0.25 | 1 | 0 |
| either | 1 | 0.75 | 0 |
| hold | 1 | 0.5 | 0 |

- Before the gate, the reply must pass what the fixer checks before it posts a rewrite: a clean case definition
  (`checkCaseLiteral`) within the diff cap (400 lines). A reply that fails either scores 0.
- The gate is the quality loop's own: `gateRewrite`, or `gateStability` for the stability focus.
- A gate-passing rewrite loses 0.25 for each expected value it invents, down to a floor of 0.1. An expected value is
  something the case says the application must answer that neither the original case nor the proven rewrite contains.
  That covers values under `equals`, `contains`, `matches`, `expected_text`, `selector` and `url`, request paths
  starting with `/`, `expected_body_contains` texts and header values. A value is looked for as it reads and as it is
  written in the source (with its escapes).
- A templated value counts by its fixed parts: `{{api}}/admin` is invented when `admin` is new, `{{saved.id}}` never is.
- These are not counted as invented: field paths, keys, action names, the plain-language wording, and the texts a
  reply must not contain (`expected_body_not_contains`).
- `tests/eval-fixer-replay.test.ts` replays every proven rewrite: each one that passes today's gate must score 1. On
  2026-12-24, 236 of the 247 passed today's gate (the other 11 break today's plain-language rule) and the mean was 0.955.
- `PROD_DEFECT` and `FALSE_POSITIVE` score 0, because they are not answers to a review of a passing case.

## Running

```
npx tsx scripts/evals/run.ts fixer-quality --split dev --limit 40
npx tsx scripts/evals/export.ts fixer-quality      # refresh the inputs (changes the eval: do it between loop runs, not during)
```

Every call goes through `claude -p` on the host login, the same path the fixer uses. Each call carries about $0.09 of
Claude Code's own context on top of the case. The cost the runner prints is the CLI's estimate at list prices; it is
real money only when `ANTHROPIC_API_KEY` is set.
