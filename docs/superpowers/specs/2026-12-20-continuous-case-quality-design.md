# Continuous test-case quality loop — design

Written 2026-12-20 from the owner's request: keep the general purpose workers busy all the time, and make them improve
cases that already pass, not only fix cases that fail. More checkpoints, more accurate, faster, atomic (no dependence on
anything outside the case). Runs as a loop, with no approvals.

## Why
The fix loop only touches failing cases. About 92 % of cases pass and are never looked at again, and workers sit idle between
runs. The engine already has a slow, cautious "periodic review" (25 cases every 6 h, every patch waits for an operator). It
cannot lift the quality of thousands of cases, and it does not prove a rewrite still passes.

## Goals / non-goals / anti-goals
- Goals: a measurable quality score per case; a loop that rewrites the weakest dimension of the lowest-scoring passing
  cases; every rewrite proven by repeat runs on workers and reverted when it does not hold; kept rewrites shipped as PRs
  (one per 10); workers kept busy.
- Non-goals: SIT script cases (a mirror of Sand Bench, not patched here); generated GUI cases (RESP/SNAP/ELEM — one table
  row feeds many cases, so they are changed through that table, not one by one); inventing product behaviour.
- Anti-goals: a rewrite that weakens a case to make it green; a case that passes but checks less than before.

## Approaches considered
1. A new, separate review pipeline (own table, own agent). Rejected: duplicates claim, apply, revert and PR code that works.
2. **Extend the periodic review path (chosen).** A new proposal source `quality_review` carries the scorecard and the focus;
   the existing host fixer agents author it; a new driver script applies, validates and reverts it using the existing
   apply/reject (reject on an applied proposal restores the file).
3. Let workers call a model themselves. Rejected: workers have no model access by design (GPW grants are off); the host
   agents are the one place with Claude.

Split of work: host agents write the improvements; workers measure and prove them (three runs, durations, stability).

## The scorecard (apps/api/src/catalog/quality-score.ts)
Computed from the case's own source text, so it works for every case with a catalogue source. Deductions from 100:
no checkpoint at all (-40); status-only checks (-20); fewer than one checkpoint per step (-10); each hard-coded record id
(-15, max -30); acknowledged non-atomic note (-25); creates without cleanup (-20); each fixed sleep of 1 s or more (-5, max
-20); observed median run over 2 minutes (-10). The weakest dimension is the **focus** of the rewrite. 90 and above is left alone.

## Safety (nothing waits for a person, so the gates are mechanical)
1. Before anything is written: same key, checkpoints not fewer, steps not fewer, score strictly higher, no new hard-coded ids.
2. After it is written: the case runs three times; the first with the auto-fix loop on, so a wrong assertion is corrected
   to what production does; the other two plain. All three must pass.
3. After the runs: the same gate again on the final source (the auto-fix must not have stripped the checkpoints back out);
   a median run more than twice as slow as before is also reverted.
4. Any failure restores the original file (the engine's own reject-on-applied path) and records why.
5. Kept rewrites reach `main` only through a PR (one per 10) that the existing PR merger merges after CI.

## Keeping workers busy
The driver watches the queue; when fewer runs are queued or running than workers online it starts a filler run (the
passing cases least recently run, a chunk sized to the idle workers). Filler runs add stability and duration evidence that
feed the score, so idle time is never wasted.

## Left to the builder
Thresholds above are starting values, set at the top of the module and the driver. Cost: each rewrite is one model call by
a host agent; three agents give roughly 60–100 a day-hour, so the whole catalogue takes days, not hours.
