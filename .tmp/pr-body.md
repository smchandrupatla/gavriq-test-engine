## What this is

The local `claude/allocator-endurance` branch diverged from `main` on 2026-11-20 and carried 51 commits that never went out through a pull request. This PR merges `origin/main` into that work (14 conflicts resolved, listed below) so it can land in one piece. It is opened as a **draft** on purpose: the conflict choices below touch files other people also edit, so please look at them before it merges. Mark it ready for review and the PR merger takes it from there.

## What it adds

- **Worker identity lanes (GPW):** each worker owns an operator and an administrator account, signs in with them before taking work, and backs off with jitter. `scripts/gpw-accounts.mjs --restore-identities` puts the in-memory identity files back after a worker restart without needing a quiet queue.
- **Endurance sweep and fix loop:** `scripts/regression-sweep.mjs` (all 40 workers, the engine allocates, runs each case up to 10 passes), `scripts/fix-case-loop.mjs` (re-runs one failing case, fixes, parks), the continuous **quality loop** (`scripts/quality-loop.mjs`, scorecard, fixer-agent rewrites), the Docker space guard reading `reclaim-last.mjs`.
- **Capacity governor** (`apps/api/src/capacity.ts`): every execution has a weight (light 1, medium 3, heavy 6); the claim admits work while the running weight fits a budget that follows processor load and timeouts. `GET/PUT /api/v1/capacity`; the allocation summary says why workers idle. A claim that finds another one deciding steps aside, and the shortlist only holds executions that fit.
- **Execution priority tiers** (`apps/api/src/priority.ts`, `docs/EXECUTION-PRIORITY.md`, CLAUDE.md): not-run/skipped first, then failing, then passing re-runs to 10 runs, then improvement.
- **Overview "Health at a glance":** pass history of each case's last 10 runs, failure causes, worker use over 24 hours, and what each skipped case is waiting for. SIT results now keep the `# SKIP` / `# TODO` reason.

## Conflict decisions to check

| File | Taken |
| --- | --- |
| `compose.yaml` | `WORKER_MAX_CONCURRENCY` stays **1** (main had 5): one execution per worker identity. Main's `SB_LOCAL_POOL_ADMINS` is kept. |
| `seed-realistic-catalog.ts`, `catalog/user-pool.ts`, `tests/user-pool.test.ts` | Main's dedicated administrator pool (`te-worker-admin-N`) is kept as is. |
| `routes/executions.ts`, `routes/workers.ts` | This branch (governor and SIT overlap on top of main's changes). |
| `scripts/fix-case-loop.mjs`, `regression-sweep.mjs`, `ops/reclaim-last.mjs`, `tests/docker-reclaim.test.ts` | This branch: main only has earlier copies of the same files. |
| `sit/cases/223-…`, `238-…` | This branch's copies, which match the Sand Bench deployed on the local stack. |
| `runners/playwright.ts` | Main's `owned-accounts` import and this branch's testable chromium check. |
| `catalog/sandbench-page-baseline.ts` | Main's "Drill set" titles plus this branch's use-case pages. |

`logs/` is no longer tracked and is now ignored (run logs and loop state were committed by mistake).

## Checks

- `tsc --noEmit` is clean apart from `@xmldom/xmldom`, which the local image I used predates (it is in `package.json`).
- Unit tests pass on the merged tree except two failures that are **already failing on `main`**: `plain-language-catalog` (5 quality-loop rewrites have an objective that is an essay or quotes a status code) and `sandbench-catalog` (`SB-E2E-GUI-RESPONSIVE-ABOUT-SMALL-MOBILE` has no visible-content check). I will address those separately.
- Fixed here: a test that checked the claim's old source text (`review-fixes` C1) and two array-index type errors in `identity-gate.test.ts`.
- The stack has been running this code for days (hot-patched into the containers).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
