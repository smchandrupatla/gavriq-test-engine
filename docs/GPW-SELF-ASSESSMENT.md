# General Purpose Worker self-assessment

17 December 2026 · Local Test Engine and Sand Bench Enterprise

## Decision

Use the local GPW team for case execution, evidence review, incident triage,
application briefings and supervised delivery. Keep production edits, release
decisions and external reporting behind their existing controls. The evidence
supports a supervised workflow. It does not establish that a worker can independently
replace a business owner, developer, security reviewer or release manager.

## What the blind exercise measured

The [exercise](../tests/gpw-blind.test.ts) generated random case identifiers,
shuffled 24 observations and withheld the expected classifications from the worker.
It scored recurrence, confidence and slowdown detection after the worker returned
the entire batch. I authored the scenarios and the implementation. This is a
repeatable internal check with hidden labels. It still needs independent validation.

| Finding in the initial run | Change | Check |
|---|---|---|
| Different query choices collapsed to one failure | Preserve business parameters, normalize volatile identifiers and credentials | Credit and debit remain separate |
| Case-sensitive expected and actual values collapsed | Preserve case in assertion text | Reversed values remain separate |
| A shared screenshot hid different transcripts | Compare all evidence types and hashes, including multiplicity | A partial match cannot establish identical evidence |
| Matching steps without evidence earned high confidence | Require corroborating evidence before using the higher confidence level | Message-only matches stay at medium |

The original code scored **20 of 24**. The same scenarios passed **24 of 24**
after the fixes. The second score is a regression result on known examples.

## Replay of retained Sand Bench observations

The [replay](../apps/api/src/gpw-assessment.ts) read one consistent database
snapshot. It kept one latest observation per case, environment and logical run,
then paired consecutive failures within each case and environment. It supplied
the worker with fingerprints and structured observations, withheld the expected
answer, and scored in random order. It used no model service and wrote no results.
The snapshot counted at least one size-matched file for each pass or failure.
For failure-step comparisons it also checked the SHA-256 of small step logs.
The replay did not rehash every historical screenshot.

| Measure | Observed |
|---|---:|
| Logical observations in this snapshot | 9,939 |
| Pending reviews in this snapshot | 0 |
| Passes or failures with no nonempty, size-matched evidence | 0 |
| Stored outcome inconsistent with the test verdict | 0 |
| Outdated application revisions in the sample | 0 |
| Exact repeat pairs correctly grouped | 246 / 246 |
| Conflicting pairs correctly separated | 58 / 58 |
| Ambiguous pairs excluded from scoring | 141 |

The 304 scored pairs accounted for 68.3% of the 445 eligible pairs. A positive
label required equal nonempty error text without a conflicting status,
classification, recorded step or HTTP code. A negative label required a conflict.
Differently worded failures with no decisive conflict remained unlabelled.
These checks measure agreement with recorded observations. They cannot establish
that two failures share an underlying cause. Independent human adjudication of
the 141 uncertain pairs is the most useful next accuracy check. Retention and
new work will change the counts in a later snapshot.

## A second test on previously unreviewed results

I froze the matching logic after the synthetic fixes and used a separate sample
of older Sand Bench results with **no GPW review record**. I did not use any of
these results to tune the matcher. The evaluator used the same label rules and
did not enqueue reviews or publish historical failures.

| Retained results outside the review queue | Count |
|---|---:|
| Logical observations | 23,374 |
| Exact repeats grouped correctly | 383 / 383 |
| Clear conflicts separated correctly | 388 / 388 |
| Pairs without a decisive label | 297 |
| Passes or failures with no nonempty, size-matched evidence | 0 |

The evaluator could score 771 of 1,068 pairs (72.2%). This exercise has no
previous worker verdict or policy revision to check. The counts from different
snapshots cannot be added to measure live coverage. A later repeat of the
review-queue check saw 10,483 observations, 249 repeats, 60 clear conflicts,
143 ambiguous pairs and no discrepancies on the scored pairs.

## Review of the worker lifecycle

| Area | What was checked | Remaining limit |
|---|---|---|
| Level 1 · execution | Worker registration, allocation, fan-out, stalls, recovery and cancellation | The configured pool size is a capacity request. Serial browser cases still use a single slot |
| Level 2 · quality | Performance against recent passes, missing assertions, repeats, changed HTTP evidence, retries and evidence-backed verdicts | An opaque script still needs an engineer to verify that its assertions test the right behavior |
| Level 2 · incident reporting | Per-application and per-environment grouping, later verified passes, deduplicated page creation, simulated publication retries and version updates | No live Confluence credentials or destination were available. The register reflects retained results |
| Level 3 · application knowledge | Local governance baselines, business and feature context, code symbols, role-specific references, changed rules, missing files and path boundaries | The index is selective. The product definition remains a draft. A matching hash does not certify legal compliance |
| Level 4 · implementation | Generated regression, isolation, before-and-after verification, exact patch approval and protection against unrelated delivery evidence | Only standalone modules are supported by the local change tool. No Sand Bench code was edited or remotely merged |
| Level 5 · coordination | Six role dependencies, claim races, retry, stop, monitoring, deployment decision, commit matching and rollback verification | A release agent was simulated against disposable data. A separate operator must authorize a real release |
| App Assistant | Browser navigation from the existing portal to the scoped workspace, assignment, worker health and delivery evidence | The workspace runs on the engine origin. The portal overlay must remain in deployment configuration |

## Safeguards added during review

- The API binds a submitted finding or role brief to the work issued on its
  lease. A modified report or omitted governance requirement is rejected.
  This verifies that the result follows the deterministic algorithm. It cannot
  judge the quality of a novel technical recommendation.
- The worker receives a digest of failure text for QA comparison. Original logs
  and test payloads remain in the engine. A test run still needs its execution inputs.
- Stored evidence is checked against its byte length and SHA-256 before verification
  and evidence-dependent actions. A database administrator can still alter the underlying store.
- A run records its total planned case count. A retained subset cannot satisfy
  the original requested scope. The earlier rollout exposed this risk when the
  first six passing recovery cases disappeared from the run before the final five
  finished. I observed the final five pass with ten evidence items. The cause of
  the earlier records disappearing was not established.
- The two bundled profiles now check complete governing documents. Changing a
  rule while keeping its old headings stops work until the baseline is reviewed.
  Business documents, features and indexed code refresh on subsequent assignments.
- Ordinary work stays within the selected application. Only a signed release
  decision and an enabled deployment grant can dispatch a GPW deployment.
  The shared local installation uses development authentication. Keep it private.

## Verification and rollout

The TypeScript check and **147 tests in 27 selected files** passed with zero
skips. The suite covered worker assignment, execution, dispatch, cancellation,
run views, role dependencies, governance, evidence, reporting, release and
recovery. It used disposable PostgreSQL databases, a separate evidence API
and Docker checks. Six evidence checks had previously skipped because discovery
searched the first 200 cases across all applications. Scoping discovery to the
Test Engine exercised all nine evidence tests. This was a focused GPW and
integration review. The full application catalog was outside the review.

The isolated two-worker deployment completed all six briefs, ran
`TE-SMOKE-HEALTH` and verified the result with one reviewed evidence item
in `run-mxqqp5ba-3bbdfe`. The local rollout uses the previously running images
with the reviewed GPW files overlaid. This keeps concurrent, unrelated work
out of the release images.

## Open operational dependencies

The local deployment has no active external diagnosis provider, Confluence
destination or authenticated Jira integration. No external message, ticket,
pull request or production deployment was sent during this assessment.
The [operating guide](GPW.md) describes the controls, activation settings,
health checks and replay commands.
