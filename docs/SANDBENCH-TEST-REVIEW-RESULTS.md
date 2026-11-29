# Sand Bench test review — results

This report records review decisions and aggregate catalog evidence. Individual execution results and evidence remain in the Test Engine database and are available through Test runs, Reports, Quality insights, or the API (`/api/v1/runs`, `/api/v1/executions/:id/evidence`). No unrun case is described as passing.

## Current status — incomplete

- The 9,262-case audit below is a historical snapshot, not the current inventory. The user reports that the catalog has since grown to 9,270 cases; the eight newer cases lack objectives, owners and run results, and two names are truncated. These newer findings still need independent reconciliation.
- On 2026-11-29, target registration was reproduced replacing an existing environment's entire configuration. The source fix merges the manifest's `application_key` into the existing configuration. A PostgreSQL regression using session-local temporary tables failed before the fix and passed afterward; all 8 target-manifest checks passed with the database regression enabled.
- At the start of the External Systems live run, the shared engine still had no `vars.api` or `vars.web` in `sand-bench-local`. The source fix was not deployed there and could not restore values already lost. The target was restored with worker-visible service URLs and demo-identity secret references for the run below; the two earlier failed health cases were **not** rerun as part of this scope.
- The Sand Bench source working tree is uncommitted; its current HEAD alone does not identify the mirrored source. Full semantic review, full execution, continuous workload and CVE monitoring remain outstanding.

### External Systems live execution — 2026-11-29

**Verdict: `INCOMPLETE / NOT RELEASE-QUALIFIED`.** All 86 selected cases now have a recorded verdict, but 41 failed, 4 were skipped/TODO, the 100-message case failed before processing its target set, and no registered case proves that a scheduled Data Feeder delivery actually fired.

- The `sand-bench-local` target was restored with worker-visible `web`, `api`, `testhub` and `dbviewer` URLs. Its health check answered successfully for all three web/API/database legs.
- Authentication was a prerequisite blocker. The initial attempt was stopped with 401 evidence. Sand Bench's own development `seedDemoIdentities` function was then run idempotently; `admin` sign-in returned 200 before the executed retry.
- The retry used `sand-bench-local`, one online multi-runner worker and a dry-run plan of 86 cases with zero exclusions.
- The 86-case scope was split by the engine's rolling-fail gate. The primary run reported 67 cases before cancelling 19 queued cases after a measured 11/20 rolling failure rate. A separate 19-case recovery run reported every cancelled case, so no selected case is unreported.

| Run | Cases | Pass | Fail | Skipped/TODO | Evidence | Exit result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| [Primary `run-mx13bg9k-d98203`](http://127.0.0.1:8797/#/run/run-mx13bg9k-d98203) | 86 planned; 67 reported | 36 | 27 | 4 | 126 items | Failed; 19 queued cases cancelled by the rolling-fail gate |
| [Recovery `run-mx13vv3h-50c54a`](http://127.0.0.1:8797/#/run/run-mx13vv3h-50c54a) | 19 | 5 | 14 | 0 | 38 items | Failed; every recovered case reported |
| **Combined external-systems verdict** | **86** | **41** | **41** | **4** | **164 items** | **Not release-qualified** |

Per-case verdicts, remarks and evidence are stored by the engine, not inferred from the aggregate:

- [Primary run evidence manifest](http://127.0.0.1:8797/api/v1/runs/run-mx13bg9k-d98203/evidence) — 67 case rows, 126 evidence items, manifest-case SHA-256 `c080e528e29bb41360930a88022f926d65960128d474ff03dff1f26416266a2e`.
- [Recovery run evidence manifest](http://127.0.0.1:8797/api/v1/runs/run-mx13vv3h-50c54a/evidence) — 19 case rows, 38 evidence items, manifest-case SHA-256 `df8becd8c43356741e178617796bf7e754867f4718043885719b1f448f4233db`.
- Both exit criteria report **evidence complete** and **zero missing evidence**. The primary manifest's `all cases reported` criterion is false by design because the rolling-fail gate cancelled its tail; the recovery manifest supplies the missing 19 verdicts.

| Registered source scope | Cases | Pass | Fail | Skipped/TODO |
| --- | ---: | ---: | ---: | ---: |
| [`168-connections-menu-navigation.sit.ts`](../sit/cases/168-connections-menu-navigation.sit.ts) | 1 | 1 | 0 | 0 |
| [`74-selenium-systems-definitions.sit.ts`](../sit/cases/74-selenium-systems-definitions.sit.ts) | 32 | 24 | 6 | 2 |
| [`74p-selenium-connections-activity-tabs.sit.ts`](../sit/cases/74p-selenium-connections-activity-tabs.sit.ts) | 2 | 0 | 2 | 0 |
| [`72-selenium-business-e2e.sit.ts`](../sit/cases/72-selenium-business-e2e.sit.ts), selected J1/J3/J4 | 3 | 0 | 3 | 0 |
| [`74d-selenium-schemes-import.sit.ts`](../sit/cases/74d-selenium-schemes-import.sit.ts), IMP1-IMP24 | 24 | 9 | 13 | 2 |
| [`75-selenium-data-feeders.sit.ts`](../sit/cases/75-selenium-data-feeders.sit.ts), DFW2 only | 1 | 0 | 1 | 0 |
| [`75d-data-feeder-targets-100.sit.ts`](../sit/cases/75d-data-feeder-targets-100.sit.ts) | 1 | 0 | 1 | 0 |
| [`10-mq-round-trip.sit.ts`](../sit/cases/10-mq-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`20-kafka-round-trip.sit.ts`](../sit/cases/20-kafka-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`30-api-round-trip.sit.ts`](../sit/cases/30-api-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`81-data-responder-kafka-round-trip.sit.ts`](../sit/cases/81-data-responder-kafka-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`81c-data-responder-api-round-trip.sit.ts`](../sit/cases/81c-data-responder-api-round-trip.sit.ts) | 3 | 3 | 0 | 0 |
| [`81d-data-responder-mq-round-trip.sit.ts`](../sit/cases/81d-data-responder-mq-round-trip.sit.ts) | 2 | 1 | 1 | 0 |
| [`81e-data-responder-ftp-round-trip.sit.ts`](../sit/cases/81e-data-responder-ftp-round-trip.sit.ts) | 2 | 1 | 1 | 0 |
| [`125-data-feeder-responder-api-round-trip.sit.ts`](../sit/cases/125-data-feeder-responder-api-round-trip.sit.ts) | 1 | 1 | 0 | 0 |
| [`126-data-feeder-responder-kafka-round-trip.sit.ts`](../sit/cases/126-data-feeder-responder-kafka-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`127-data-feeder-responder-mq-round-trip.sit.ts`](../sit/cases/127-data-feeder-responder-mq-round-trip.sit.ts) | 2 | 0 | 2 | 0 |
| [`128-data-feeder-responder-ftp-round-trip.sit.ts`](../sit/cases/128-data-feeder-responder-ftp-round-trip.sit.ts) | 2 | 1 | 1 | 0 |

Build and source identity:

- Test Engine repository HEAD was `7222519055d5d55a0634b6dd1151ffdc5f245048`; its working tree was uncommitted.
- Sand Bench's deployed health response and OCI revision label both report `commit=unknown`. The API image is `sha256:7e89bad1e1ac3699b99788a75acbdba18a0572f99fa0e4847008acaccf722f30` (created 2026-11-28 23:36 UTC); worker and web images are `sha256:3b42bd8090702c5339a42f51b0f16e687d137ebdf62e85c359bcd619295a435a` and `sha256:535317b0609605e0b0ea0851fe760ec932ca3489abc29ecf03e1fd0781058e61`. These are immutable image identifiers, not a source commit.
- The Sand Bench source working tree next to the containers was on `2cc863588c899218cea4a91f658827b2536ca423` and dirty. That checkout alone does **not** identify the deployed image.

Failure evidence and release implications:

- The new External Systems menu navigation case passed. The 74-series connection setup and persistence set had 24 passes, 6 failures and 2 TODO skips; both 74p activity/portal cases failed.
- Isolated schema-import checks had 9 passes, 13 failures and 2 TODO skips; the selected end-to-end import/feeder journeys all failed. A complete, authenticated schema-to-scheduled-feeder journey was not proven.
- The 100-message case failed its first target connectivity check for `ext_sanctions`, so it did **not** prove 100-message delivery to every target.
- API/Kafka/MQ/FTP core round trips were 0/6. Inbound events were not recorded and outbound Kafka/MQ/API delivery was not independently confirmed at the receiver.
- API Data Responder coverage passed (the 125 case and all 3 cases in 81c). Kafka/MQ/FTP send cases did not establish end-to-end delivery: the configured Kafka/MQ/FTP adapters reported failed sends, and the 100-message target probe failed. The passing MQ/FTP cases above are lifecycle/control checks, not successful upload or queue proof.
- Sand Bench `/ready` listed API, Kafka, MQ and FTP as configured; the failures therefore cannot be explained as an intentionally unconfigured simulated path.
- `DFW2` verifies the `Run now`, `Immediate` and `Run later` controls and failed in this run. No registered executable case proves that a saved future Data Feeder run automatically fired; scheduled delivery remains unverified.
- The first authentication attempt `run-mx131le1-b57160` is retained for audit (401 failures, 8 reported, then cancelled) but is not included in the 86-case aggregate. The final two runs above used the verified sign-in baseline.

### Production npm advisory triage

On 2026-11-29, `npm audit --omit=dev` reported five affected packages: four high and one moderate. `npm ls --all --omit=dev` identified the installed paths below. These are package advisories, not demonstrated exploits; reachability and deployed-image versions still require investigation.

| Package | Observed path and initial disposition |
| --- | --- |
| `e2e` 0.19.0 | Direct dependency and used by the E2E runner; affected through its bundled `zod`. Audit proposes `e2e` 0.25.0, a breaking upgrade requiring compatibility and runner validation. |
| `zod` 4.6.5 and 4.6.1 | Direct and transitive dependencies; the advisory concerns memory exhaustion while validating oversized constrained collections. Update all affected copies and assess exposed validation paths; a top-level update alone may not fix the copy under `e2e`. |
| `fast-uri` 3.1.6 and 4.1.3 | Transitive through Fastify's schema compiler and serializer. Audit reports compatible fixes; update the lockfile and validate URI and schema handling. |
| `fastify` 5.12.3 | Direct API-server dependency; audit reports fixes for HTTP/2 trailer handling and header validation. Update within the supported range and test server behavior; HTTP/2 exposure is not established. |
| `undici` 7.30.0 | Transitive through `@ai-sdk/provider-utils`. Audit reports compatible fixes for several client vulnerabilities; update the lockfile and assess which affected features are used. |

No dependency was upgraded as part of this triage. The audit covers the npm production graph, not container OS packages, other ecosystems, or ongoing monitoring.

## Reviewed baseline and catalog outcome

- Synchronized the Test Engine's Sand Bench mirror from the current Sand Bench working tree; the resulting source check is clean. The current Sand Bench registration check found **0 unregistered cases across 1,703 parsed tests**.
- The source mirror contains 221 SIT files and 1,760 discoverable cases after removing an obsolete pre-manifest copy of `71-selenium-screen-coverage.sit.ts`. The stale suite duplicated 70-series page-header checks; seven Test Engine-owned SIT files were preserved.
- Reconciled the live catalog, then corrected the concatenated `IMP-LOAD002` title that scanners had truncated. The final reconciliation updated **1,759 existing SIT registrations, created 1 replacement registration, and archived 1 superseded title**; together with the initial reconciliation, 52 stale registrations have been archived. A subsequent dry-run was idempotent: **1,760 existing, 0 created, 0 stale**.
- The resulting catalog has **9,262 active cases** (7,214 Sand Bench catalog cases, 288 Test Engine self-tests, and 1,760 SIT cases) and **287 archived cases**.
- Before removing the stale mirror, the active catalog had 25 duplicate-title groups. After reconciliation and reseeding, the audit found **0 duplicate normalized titles and 0 duplicate automation links**.
- The active catalog has no missing objective, preconditions, test data, automation link, owner, component, environment, duration, visibility, test type, test level, expected result, priority, or severity; no empty/non-array step lists were found.
- **Structured requirement links remain a gap:** no active case has a `requirement_id`. Exact automation/source references are retained; no requirement IDs were fabricated.
- Metadata completeness and exact duplicate checks do not prove that every priority/severity is semantically correct or that similarly titled cases never overlap in intent. The stale page-header suite was a confirmed redundant group and was removed; a full human semantic review of every case is not claimed.

## Implemented corrections

- One complete Sand Bench inventory now drives seeding, plain-language validation, and atomicity checks. Five previously omitted groups are covered.
- HTTP cleanup runs after skipped preconditions, assertion failures, cancellation, and timeouts. Created IDs are retained even when a creation-response assertion fails; cleanup errors remain failures.
- Run setup captures Sand Bench's actual `runId`; automatic run cleanup deletes the case-owned run and verifies absence. Schema/dataset cleanup reads the current version before deletion and verifies absence.
- Protected write surface probes explicitly test an unauthenticated refusal, with no authenticated writes or blanket acceptance of server errors. These are access-boundary probes, not claims of successful feature coverage.
- Event assertions match the event code, actor, and creation time in the same history entry. Existing business-event requirements remain real failures when the application does not emit them.
- Signed-in responsive and page-availability checks assert the requested browser title and visible heading, replacing fixed rendering delays and empty-shell checks. Browser/viewport coverage and case keys are retained. Page identities were inspected in the immutable source; live browser validation remains pending.
- Generated-file acceptance checks assert storage counts, the requested filename, successful forwarding, channel, and correlation tag. The persistence case also looks up its own saved message ID. Stale future-feature descriptions were updated.
- Staging creates distinct operator/admin pool identities even when a schema already exists. Shared API/worker image builds are deduplicated without dropping required services.
- Catalog writes are batched inside a transaction so case definitions and suite membership publish together. Seeding no longer claims to have verified a live application.
- SIT key allocation now lengthens its deterministic hash suffix until it finds an unused key, preventing a collision with a previously allocated shortened key.
- Test Engine and Sand Bench health checks now identify their respective APIs in the title. Similar authorization probes distinguish a tenant user from a platform user.

## Validation performed

- On 2026-11-29, Test Engine run `run-mx10y51z-835713` executed the registered read-only API health smoke and health performance cases against `sand-bench-local`. **Both failed**: the environment lacked the `api` template variable, so the first could not resolve it and the performance runner could not construct a URL. See Jira KAN-2261. This is not a pass and the remaining catalog has not been run as part of this check.
- A production-only npm advisory audit on 2026-11-29 reported **0** dependency findings for Sand Bench and **5** affected packages for the Test Engine (4 high, 1 moderate); the latter require triage and remediation. A package finding is not proof of exploitability. These audits do not cover container OS packages or every CVE.
- Focused SIT inventory/result and Sand Bench catalog tests: **23/23 passed**.
- Mirror sync tests: **8/8 passed** on the host, including the Git-source and obsolete-mirror cleanup regressions.
- The final source sync check was clean; Sand Bench's live registration check found **0 unregistered cases across 1,703 parsed tests**.
- SIT catalog import and the live Test Engine seeder were applied. The final dry-run completed without key conflicts and was idempotent. A live API audit covered all **9,262 active cases**: zero duplicate normalized titles, zero duplicate automation links, zero missing required metadata in the audited fields, and zero invalid/empty step lists.
- The latest live audit found **no structured `requirement_id` on any of the 9,262 active cases**. Source/automation references are retained, but they are not a substitute for verified requirement links; no IDs were fabricated.
- `docs/TEST-CASE-CATALOG.md` was regenerated from the live API for all **9,262 active cases**.
- Catalog-shape and duplicate audits are not a substitute for executing each test or manually verifying every assertion against a requirement. Full deployed SIT execution, GUI validation, and the release gate remain unrun against this working-tree baseline.
- Full repository typecheck is **not green**: it reports type errors across numerous mirrored SIT source files (including missing `sinceMs` arguments and `unknown` response bodies), outside the focused catalog tests.
- Full post-deployment SIT execution, GUI validation, and the release gate were **not run**. They require a deployment built from this working-tree baseline; the existing shared stack is not that build and the release gate redeploys shared services.

## Reproduction

Run the seeder against its database, run the repository's plain-language/catalog checks, and use `TE_BASE=<engine URL> node scripts/generate-test-case-docs.mjs` for the generated catalog. For the Sand Bench registration audit, run `node scripts/test-engine/sync-sit-registration.mjs --check`.
