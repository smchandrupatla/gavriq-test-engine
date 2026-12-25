# Periodic test improvement agent

The API ticker adds a bounded batch of catalog cases to the existing fixer-agent queue. The host-side agent reviews one case at a time and can propose a replacement case definition. Periodic proposals always wait for an operator to approve them in **Defects → Fix log**; they are not applied automatically.

The defaults are 25 cases every six hours, at most 50 pending periodic reviews, and a 90-day interval before a case is reviewed again. The scheduler chooses cases that have never been reviewed first, then the oldest review. Only cases with source definitions in `apps/api/src/catalog/` can be proposed as source patches. A review that finds no safe change is marked `no_change`.

Start the host-side agent once:

```powershell
.\scripts\start-fixer-agent.ps1
```

It uses the local `claude` CLI, or `ANTHROPIC_API_KEY` from the host environment when the CLI is unavailable, and `WORKER_API_KEY` when configured. The API creates review work even while the host agent is offline, but the queue is capped. Stop the process with:

```powershell
.\scripts\start-fixer-agent.ps1 -Stop
```

| Environment variable | Default | Purpose |
|---|---:|---|
| `TEST_IMPROVEMENT_AGENT_ENABLED` | `true` | Set `false` to stop periodic review enqueueing. |
| `TEST_IMPROVEMENT_TICK_MS` | `21600000` | Time between catalogue sweeps. |
| `TEST_IMPROVEMENT_BATCH_SIZE` | `25` | Maximum new cases per sweep, capped at 100. |
| `TEST_IMPROVEMENT_QUEUE_CAP` | `50` | Maximum pending or claimed periodic proposals. |
| `TEST_IMPROVEMENT_REVIEW_DAYS` | `90` | Minimum age before a case is reviewed again. |
| `TEST_IMPROVEMENT_MODEL` | `INSIGHTS_MODEL` or `claude-opus-5-5` | Model used when the host API-key path is selected. |

Approving a proposal writes the reviewed replacement into its catalog source and starts the normal catalog reseed. Rejecting it records the decision without changing the test case. The API checks that the source still contains the exact version the agent reviewed, so a stale proposal must be reviewed again.

## Continuous quality loop (cases that already pass)

The prompts the fixer uses here live in `apps/fixer-agent/src/prompts/quality.ts`. They are scored offline by the fixer-quality eval and improved by the prompt-research loop: see [CLAUDE-COOKBOOK-PATTERNS.md](CLAUDE-COOKBOOK-PATTERNS.md).

The periodic review above is slow and waits for a person. `scripts/quality-loop.mjs` is the continuous version: it keeps improving
cases that pass, proves each change on the workers, and puts back any change that does not hold. Design:
[2026-12-20-continuous-case-quality-design.md](superpowers/specs/2026-12-20-continuous-case-quality-design.md).

```powershell
node scripts/quality-loop.mjs --app sand-bench --env sand-bench-local --parallel 4 --repeats 3 --pr-every 10
# a first trial of three cases, no pull request, no filler runs:
node scripts/quality-loop.mjs --max-cases 3 --parallel 3 --no-pr --no-filler
```

- **Scorecard** (`apps/api/src/catalog/quality-score.ts`): read from the case source. Checkpoints (each `expect_json` path, `expected_*`,
  `assert_*`), hard-coded record ids, fixed waits, a case that says it is not yet atomic. The weakest area is the focus given to the agent.
  `GET /api/v1/quality-reviews/candidates` lists the weakest passing cases; the bar is raised (3, 5, 7, 9 checkpoints) when none is left.
- **Rewrite**: a `quality_review` proposal, written by a host fixer agent (fixes are claimed before reviews).
- **Gate**: same key, no step or checkpoint removed, no new hard-coded id, measurably better. Then applied, then run `--repeats` times
  (the first with the auto-fix loop on, the rest as they stand). Any failure puts back that case's original text
  (`POST /api/v1/quality-reviews/:id/revert`, which touches only that case's text, not the whole file).
- **Out of scope**: SIT script cases (a mirror of Sand Bench) and generated GUI cases (RESP/SNAP/ELEM, changed through their table).
- **Busy workers**: when fewer runs are queued than workers are idle, a filler run of the least recently run passing cases is started.
- **Clean replacements only**: both the agent and the engine refuse a replacement that is not a single object literal
  (`apps/api/src/catalog/literal-check.ts`); a generated-page row must be a plain `{ code, path, name }` row.
- State: `logs/quality-loop.state.json`.
