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
