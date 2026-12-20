# Flaky-case stability step — design

Written 2026-12-20 from the owner's request ("yes, build the flaky-case fixing step"), the second half of the standing
execution-priority rule: *passing cases are run again until each has 10 runs, and the flaky ones are fixed*
(`docs/EXECUTION-PRIORITY.md`, tier 2). It runs as another mode of the continuous quality loop, with no approvals.

## Why
The overview reported about 1,700 flaky cases. Looking at what they actually failed on (24 h of results, grouped by
normalised message) showed three things:

1. **Most of it was history, not the cases.** Before the rollout of 2026-12-20 07:35Z, forty workers shared eight
   processors and first-load timeouts (30 s) were the commonest failure. A case that failed then and passed since still
   shows as "flaky" while those results are among its last ten. Counting only results since the rollout, about 15–35 of
   roughly 1,000 measured cases are mixed (7 days: 1,635; 24 h: 234; 6 h: 34).
2. **What is left is mostly the machine.** About half of the remaining failures are timeouts, lost connections or missed
   speed limits. No change to a case's text fixes a busy machine, and the capacity governor is the right tool for that.
3. **A small remainder is the case:** a sign-in as an administrator that hits the sign-in limit, a shared name or record,
   a wait that is a guess, a plain test bug (`value.replace is not a function`). These are fixable one by one.

So the step must (a) look only at recent results, (b) tell the two kinds apart before spending any model usage, and (c)
never buy steadiness by checking less.

## Goals / non-goals / anti-goals
- Goals: find cases whose recent results are mixed; rewrite the ones whose failures the case itself can fix; prove each
  rewrite with repeat runs; ship kept rewrites as pull requests; show where the flakiness is, across every case.
- Non-goals: SIT script cases (mirrors of Sand Bench, not patched here) and the generated screen cases (one table row feeds
  many cases): they are covered by the report, not rewritten one by one. Changing the capacity governor or the runner (the
  evidence after the rollout does not call for it; the report will show it if that changes).
- Anti-goals: a case made green by loosening what it checks, a longer limit, a retry that hides a real failure.

## Approaches considered
1. A new loop, table and agent. Rejected: duplicates claim, apply, revert and PR code that works.
2. **A `stability` focus of the existing quality review (chosen).** Same proposal source (`quality_review`), same agents,
   same apply/revert/PR machinery; new candidate query, new gate, new prompt, and `quality-loop.mjs --mode stability`.
3. Retry-on-fail in the runner. Rejected: it hides flakiness instead of fixing it and makes passes count for less.

## Candidates (apps/api/src/quality-review.ts `flakyCandidates`)
Catalogue cases with a source literal whose newest ten results **inside the window** (default 6 h in the loop, 24 h in the
API) include at least one pass and one failure, with at least 4 results. Most unsteady first. Results older than the
case's last stability review are not counted again, a case reviewed in the last 2 days is left alone, and a case with an
open proposal (or one applied in the last 2 hours, still being proved) is skipped, so two loops never edit the same case.
Each candidate carries its evidence: runs, passes, failures, the failure messages grouped (`catalog/stability.ts`
`failureSignature`, `failureKind`), typical durations of passing and failing runs.

## Telling the machine from the case (`failureKind`)
`load` (timeouts, lost connections, waiting for a page), `perf` (a missed speed limit), `rate-limit` (too many sign-ins),
`sign-in` (credentials refused), `data` (an answer that was not what the case expected), `other`. A case whose failures
are all `load` or `perf` is **load-only**: the loop records it and does not call the agent (no model usage spent on a
certain NO_CHANGE). The rest go to the agent with the evidence.

## The agent (apps/fixer-agent/src/agent.ts `buildStabilityPrompt`)
Told which kind of unsteadiness it may fix (a fixed or guessed wait, shared state such as a shared administrator account or
a name another case can change, a read that happens before the create finished, a test bug) and that it must answer
`NO_CHANGE` when the failures are only load or when steadying the case would need loosening a check. It may not raise
timeouts (the engine already gives browser steps 45 s, a sign-in 90 s, a case 180 s), add sign-ins, or change anything the
case asserts.

## Safety: mechanical gates (catalog/stability.ts `gateStability`)
1. Before anything is written: same key; the text really changed; steps and checkpoints not fewer; no new hard-coded id;
   no new fixed wait; cleanup kept; **every asserted value (expected status, `equals`, expected text, URL, title) still
   present and no speed or error-rate limit raised**; no step waiting over 180 s or case over 15 min; objective still plain
   language; score not lower.
2. After it is written: the case runs **six times in a row, all plain** (no auto-fix, tier 2). A flaky case that failed
   38 % of the time passes six runs by luck about 6 % of the time; any failure puts the original text back.
3. After the runs: the same gate on the final source; a case that became much slower is reverted.
4. Kept rewrites: one pull request per 5, from a fresh worktree off `origin/main`; the PR merger merges it.

## Seeing where the flakiness is (`GET /api/v1/quality-reviews/stability-report`)
Across every case (SIT and generated included): how many were measured, how many are mixed or always failing, per family,
the share of failures that look like the busy machine, and the failure messages shared by the most cases. A cause shared by
hundreds of cases shows up as one line, which is the signal to look at the runner or the capacity governor instead of at
cases.

## Running it
`node scripts/quality-loop.mjs --mode stability [--since-hours 6] [--min-runs 4] [--parallel 2] [--repeats 6] [--pr-every 5]`
State `logs/stability-loop.state.json`; drain with `logs/stability-loop.stop`; safe to stop and start again (an applied but
unproven rewrite is put back on start). Candidates come back by themselves as new results accumulate, so the loop is
meant to stay up; when none is left it checks again every 10 minutes.

## Open points
- Whether a kept rewrite really steadied the case is read from later results: a case still mixed 2 days after its rewrite
  comes back as a candidate (counting only results since the rewrite).
- The SIT mirror cases (about 15 of 175 measured in the last 6 h) fail on whole-file timeouts and administrator sign-ins;
  the fixes belong to Sand Bench's own suite, so they are reported, not patched.
