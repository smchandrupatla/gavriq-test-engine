# Execution priority (standing rule)

Owner decision, 2026-12-20. This is how the engine decides what to run next, whoever asks for it. It is part of the implementation charter for the Sand Bench drive to a finished state: every case ends up passing, and passing steadily.

## The order

| Tier | Which cases | What we do with them |
|------|-------------|----------------------|
| **0** | **Not run, or skipped** (no verdict yet) | Run them first. A skipped case has told us nothing. If a re-run still skips, find what it is waiting for (see "Skipped cases" below). |
| **1** | **Failing** (latest result failed) | Once tier 0 is clear: find the cause and fix it. |
| **2** | **Passing** | Once tiers 0 and 1 are clear: run them again until each has **10 runs**. A case that fails in those runs is flaky: fix the flakiness. |
| 3 | Passing, already steady | Improvement work (rewrites with more checkpoints, runs that only keep idle workers busy) uses what the others leave. |

A run somebody asks for by hand has no tier and counts as tier 0: a person's request is never queued behind the machine's own housekeeping.

## How it is enforced

- **The engine** (`apps/api/src/priority.ts`, `routes/executions.ts`): a free worker takes the lowest tier first; inside a tier the order is unchanged. The tier is `metadata.priority_tier` on the queued execution.
- **The callers say which tier a run belongs to when they queue it:** the regression sweep (`scripts/regression-sweep.mjs`) queues tier 0 for not-run/skipped cases and tier 2 for passing cases below the target (one tier per run, never mixed); the fix loop (`scripts/fix-case-loop.mjs`) is tier 1; the quality loop and its filler (`scripts/quality-loop.mjs`) are tier 3.
- **The capacity governor** (`apps/api/src/capacity.ts`) still decides what fits on the machine. If the next execution of a higher tier is too heavy for the room left, a lighter one from a lower tier may use the gap, so no worker idles while work waits; an execution that has waited five minutes is let through slightly over budget, so a heavy one is never starved.

## Skipped cases

A skipped case is not "done": it has no verdict. There are two kinds.

1. **Stale skips**: the case was skipped because of something that has since been fixed (a worker without a browser, a stack that was restarting). Running it again clears it. These come first.
2. **Skips that come back**: the case was run again and skipped again, because it needs something the stack does not have (a service that is not running here, a seeded user, a setting, HTTPS, a known product defect it is tracked under). The worker now records **what it waited for** in the result, and the Overview lists the waiting cases by what they need. Clearing that need clears the cases; until then they wait on the list and do not hold up tiers 1 and 2.

## The 10 runs

"10 runs" means 10 results with a verdict on the environment. The Overview chart *How many of the last 10 runs passed* shows where the cases stand. A case that has passed every run it has had counts as steady once it has 10; one that has failed in its last 10 is flaky and goes to the fix loop.

**Flaky cases** (passes and failures mixed) are looked at on recent results only, so failures left over from an overloaded spell that has since been fixed are not blamed on the case. The stability step (`node scripts/quality-loop.mjs --mode stability`, design: `docs/superpowers/specs/2026-12-20-flaky-case-stability-design.md`) leaves alone the cases whose failures are only the busy machine, rewrites the ones the case itself can fix (without checking less), proves each rewrite with six plain runs at tier 2, and `GET /api/v1/quality-reviews/stability-report` shows where the flakiness is across every case.
