# Test Case Baseline

Every case must be independently runnable against the canonical seeded target state described here. A suite is a grouping, not a setup mechanism. Cases may create temporary, uniquely named fixtures, but must restore the target to this baseline before completion.

## Test Engine Target

- API schema is migrated and the realistic catalog is seeded.
- The self-test fixture application `te-selftest-fixtures`, its fixture cases, and `te-selftest-target` environment are provisioned by `deploy/engine-staging/deploy.mjs`.
- Claim/worker-protocol cases require the target's execution queue to be empty and no live worker to claim work. They must verify those conditions in their own precondition steps and skip when the isolated target is not available.
- Never mutate shared application/environment fixtures unless the case snapshots and restores the exact prior values.

## Sand Bench Target

- The deployed API and web portal are healthy; the portal root is the login page.
- The demo operator/admin identities, ISO 20022 message types used by cases, and explicitly required baseline catalogs (for example external-system stubs) are provisioned by the target's seed/deployment process.
- Cases must not consume records created by another test. Create a case-owned record when one is needed, use a unique run-specific identifier, and clean it up or restore its exact prior state.
- If a required baseline fixture is absent, the case must report a missing prerequisite/skip; it must not silently borrow the first record returned by a shared collection.

## SFS Target (gavriq-sfs-enterprise)

- The SFS platform API runs in the development class (`PLATFORM_ENV=dev`), so the dev-only demo personas of `services/platform-api/routes_dev_login.go` can sign in; the worker holds the demo password in `SFS_DEV_PASSWORD`. Dev sign-in is refused in every other class, which is why no SFS production environment is registered.
- One product, one application: SFS is registered as `gavriq-sfs-enterprise` (environments `gavriq-sfs-enterprise-local` and `gavriq-sfs-enterprise-integration`). Jira GSFSE-1740 (EP-49 S-H1) plans the same application under the key `sfs` with environments `sfs-local` and `sfs-integration`: those names map to `gavriq-sfs-enterprise`, `gavriq-sfs-enterprise-local` and `gavriq-sfs-enterprise-integration`. Do not register a second application for SFS.
- Intake cases need one screening list in force for the bank `northbridge-uk` that holds the made-up entity Veltrano Holdings Ltd. The integration environment provisions it (`node infra/integration/sandbench/provision.mjs`, maker `admin`, promoted by `checker`) as its own list, source `TE-BASELINE` (`scenarios/te-baseline-lists.json`), beside the Sand Bench proving pack.
- The clean payment's creditor account is unique to the case run (`DE00TEST{{rand}}0000002`): the provisioned rule RULE-VELOCITY-MULE alerts on five payments an hour to one creditor account.
- Channel messages land in the personas' tenant only when SFS runs with `SFS_INTAKE_TENANT=northbridge-uk`.
- Event framework cases need the desks of ST-EVT-21 receiving (API, Kafka, MQ and FTP desks at `{{apiPortal}}`, `{{kafkaPortal}}`, `{{mqPortal}}`, `{{ftpPortal}}`), one subscription per channel, and the environment variables `mq_inbound_queue` (SFS_MQ_INBOUND_QUEUE) and `evt_webhook_sink` (`webhook:<SFS_EVENTS_WEBHOOK_NAME>`). `SFS-EVT-SEQUENCE-GAP-FREE` clears the API desk's record first and so must not run beside another case that reads it. Each intake case checks this first and is skipped, not failed, without it. `SFS-INTAKE-API-FAILS-CLOSED-WITHOUT-LIST` is the reverse: it runs only on a fresh deploy with no list.
- The machine-key case needs SFS started with `SFS_INTAKE_API_KEY` (32 characters or more) and `SFS_INTAKE_TENANT=northbridge-uk`, and the worker holding the same key.
- Payments, alerts and cases have no delete route in SFS. Cases use message ids unique to the run and never assert on shared counts; the retention sweep removes raw records after 7 days. The maker-checker case leaves one loaded, never active, list version under a source unique to the run.
- Kafka, MQ and FTP cases check the channel table first and skip where the connector is not configured.
- Specified cases (`specifiedOnly`, tag `specified-not-executable`) are drafts that no planner queues; they become executable when the SFS story they wait for lands and the author confirms the steps.

## Restoration

- HTTP catalog cases declare teardown in `CaseDef.cleanupSteps`; the worker passes it to the HTTP runner, which attempts every cleanup step after pass, failure, skip, exception, timeout, or cancellation.
- Cleanup should use the target's supported delete/archive operation and current ETag. Cleanup failure fails the case and is reported with the original test result.
- A hard worker/process stop can bypass `finally`. Mutating targets therefore need bounded, idempotent recovery for orphaned run-prefixed fixtures before the baseline can be considered restored.
- Browser session state is isolated by the per-case browser context, but backend state changed by a browser workflow still requires explicit case cleanup.

This baseline document describes the contract; it does not claim that every legacy mutating case has already been migrated. Cases without supported rollback remain known gaps and must not be presented as baseline-restoring until cleanup or a recovery mechanism is added and verified.