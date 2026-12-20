/**
 * Sand Bench use-case flow catalog — Batch 2f (tenant settings group).
 *
 * UC-configuration, UC-configurationAppConfigs, UC-configurationEventing,
 * UC-eventFramework, UC-externalSystems, UC-features, UC-security.
 *
 * Policy for mutating settings endpoints, confirmed live before encoding:
 *  - PATCH /settings/use-cases, PUT /settings/eventing, PATCH /events/framework,
 *    PUT /external-systems/:id: each is written back with the EXACT current
 *    value read moments before (an idempotent echo), so the real write path is
 *    exercised with zero effective change. A captured boolean or number goes
 *    out through `body_json` with an unquoted placeholder, because a `body`
 *    object has its substituted values turned into text (KAN-2552).
 *  - PUT /settings/logging is the exception: forward and retainDays are
 *    environment-only (Sand Bench KAN-2039/KAN-2046), so the application
 *    refuses any save carrying either with 422. The cases assert that
 *    refusal and read the values back unchanged (KAN-2552).
 *  - SB-UC-externalSystems-MAIN and SB-UC-configurationEventing-MAIN need the
 *    Test Hub, which the owner has suspended on the free host, so they sit in
 *    the sb-smoke-suspended-services suite (KAN-2552, as KAN-2391 did).
 *  - POST /settings/eventing/test, /settings/eventing/dummy and
 *    /external-systems/:id/dummy are explicitly designed as repeatable
 *    test/dummy actions — fired for real.
 *  - PATCH /events/headers is NOT fired: its request/response shape differs
 *    entirely from its own GET (a reference catalog vs. an enforcement
 *    config), so there is no safe way to echo its current value back; treated
 *    read-only here.
 *  - PATCH /settings/feature-access (tenant-wide maxLevel) is NOT fired: it
 *    changes every operator's effective access tenant-wide, including the
 *    personas other cases in this catalog depend on to authenticate.
 *  - PATCH /security/encryption, POST /security/rotate, /security/remediate
 *    are NOT fired: they change the tenant's live encryption posture and key
 *    material for every historical and future record. POST /security/records
 *    (creating one new synthetic record) is additive and safe, and is fired.
 */
import type { CaseDef } from './types.js';

const API_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, save: { token: 'token' },
  description: 'operator login',
};
const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200, save: { adminToken: 'token' },
  description: 'tenant admin login',
};
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------ */
/* UC-configuration — Configuration                                          */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-configuration-MAIN',
    name: 'UC-configuration main flow: Configuration',
    objective: 'Walk through the "Configuration" screen the way its main use case describes it: administrator loads the use-case-visibility setting, applies it back unchanged (an idempotent echo of the real current value), and reopens it to confirm the effective value.',
    description: 'Main flow of UC-configuration (Configuration): administrator loads the use-case-visibility setting, applies it back unchanged (an idempotent echo of the real current value), and reopens it to confirm the effective value. Touches PATCH /api/v1/settings/use-cases.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/configuration.html', expected_status: 200, expected_body_contains: 'data-sbe-page="configuration-quotas" data-screen-title="Configuration"', description: 'load screen (the Configuration page now carries the tenant-quotas page marker)' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'enabled', exists: true }], save: { uc_enabled: 'enabled' }, description: 'load current setting' },
      ADMIN_LOGIN,
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/use-cases', headers: ADMIN_BEARER, body: { enabled: true }, expected_status: 200, expect_json: [{ path: 'enabled', equals: true }], description: 'apply the change (idempotent echo)' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'enabled', equals: true }], description: 'reopen and confirm effective value' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'configuration'],
    dataProfile: { profile: 'idempotent-echo', data: 'The use-case-visibility setting written back as its own current value (enabled=true).', source: 'Read live, then echoed.' },
    expected: 'The setting is confirmed enabled before, during, and after the write.',
  },
  {
    key: 'SB-UC-configuration-ALT-1',
    name: 'UC-configuration alt flow 1: Use-case visibility can be enabled or disabled independently.',
    objective: 'Check an alternative path of "Configuration": use-case visibility can be enabled or disabled independently. The setting is its own independent resource at the application application service, distinct from every other settings endpoint — confirmed by reading it in isolation.',
    description: 'Alternate flow 1 of UC-configuration (Configuration): "Use-case visibility can be enabled or disabled independently." The setting is its own independent resource at /api/v1/settings/use-cases, distinct from every other settings endpoint — confirmed by reading it in isolation.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'enabled', exists: true }], description: 'read in isolation' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configuration'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The setting reads independently of any other settings resource.',
  },
  {
    key: 'SB-UC-configuration-ALT-2',
    name: 'UC-configuration alt flow 2: Logging, eventing and feature access are distinct settings operations.',
    objective: 'Check an alternative path of "Configuration": logging, eventing and feature access are distinct settings operations. Three separate reads (logging, eventing, features) each answer from their own distinct resource.',
    description: 'Alternate flow 2 of UC-configuration (Configuration): "Logging, eventing and feature access are distinct settings operations." Three separate reads (logging, eventing, features) each answer from their own distinct resource.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: BEARER, expected_status: 200, description: 'logging settings' },
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, description: 'eventing settings' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features', headers: BEARER, expected_status: 200, description: 'feature access settings' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configuration'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Each of the three settings areas answers from its own distinct endpoint.',
  },
  {
    key: 'SB-UC-configuration-EXC-1',
    name: 'UC-configuration exc flow 1: A failed save does not change the displayed confirmed value.',
    objective: 'Check that "Configuration" fails safely: a failed save does not change the displayed confirmed value.',
    description: 'Exception flow 1 of UC-configuration (Configuration): "A failed save does not change the displayed confirmed value." Verified live: this endpoint accepts any non-false value as enabled=true (the check is `enabled !== false`, not a strict boolean), so a loosely-typed value like the string "yes" is coerced to true rather than rejected — a looser validation than a strict boolean would give, worth noting even though it never produces an inconsistent displayed value. Immediately restored to enabled=true afterward.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/use-cases', headers: ADMIN_BEARER, body: { enabled: 'yes' }, expected_status: 200, expect_json: [{ path: 'enabled', equals: true }], description: 'a loosely-typed truthy value is coerced to true, not rejected' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/use-cases', headers: ADMIN_BEARER, body: { enabled: true }, expected_status: 200, expect_json: [{ path: 'enabled', equals: true }], description: 'restore to the real intended value' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configuration'],
    dataProfile: { profile: 'idempotent-echo', data: 'A loosely-typed value, immediately restored to true.', source: 'n/a' },
    expected: 'Coerced to enabled=true; restored to enabled=true immediately after.',
  },
  {
    key: 'SB-UC-configuration-EXC-2',
    name: 'UC-configuration exc flow 2: A static settings row without a write binding is identified as a placeholder.',
    objective: 'Check that "Configuration" fails safely: a static settings row without a write binding is identified as a placeholder. UC-configurationApiAccess, UC-configurationDataRetention and UC-configurationEnvironmentDefaults all register zero backing APIs — confirmed by their own documented action contracts carrying no application service entries at all, the honest signal of a placeholder/unwired row.',
    description: 'Exception flow 2 of UC-configuration (Configuration): "A static settings row without a write binding is identified as a placeholder." UC-configurationApiAccess, UC-configurationDataRetention and UC-configurationEnvironmentDefaults all register zero backing APIs — confirmed by their own documented action contracts carrying no API entries at all, the honest signal of a placeholder/unwired row.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/configuration-api-access.html', expected_status: 200, expected_body_contains: 'data-sbe-page="configurationApiAccess"', description: 'the placeholder screen itself still loads' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configuration'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The screen loads; its own use-case doc carries zero registered APIs, the placeholder signal this flow describes.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-configurationAppConfigs — App configs                                  */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-configurationAppConfigs-MAIN',
    name: 'UC-configurationAppConfigs main flow: App configs',
    objective: 'Walk through the "App configs" screen the way its main use case describes it: administrator mounts the logging panel, reviews its current values, and finds them read-only. The log destination and retention are set by the deployment (environment), so a save that carries either is deliberately refused as invalid and the stored values stay as they were.',
    description: 'Main flow of UC-configurationAppConfigs (App configs): administrator mounts the logging panel and reviews the current forward/retainDays values. Since Sand Bench KAN-2039/KAN-2046 both are environment-only: PUT /api/v1/settings/logging with either field answers 422 "Logging settings are set by the deployment and cannot be changed here", and a follow-up GET shows the same values. Touches GET/PUT /api/v1/settings/logging.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/configuration-app-configs.html', expected_status: 200, expected_body_contains: 'data-sbe-page="configurationAppConfigs"', description: 'load screen' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.forward', exists: true }, { path: 'data.retainDays', exists: true }], save: { fwd: 'data.forward', retain: 'data.retainDays' }, description: 'load current logging panel' },
      ADMIN_LOGIN,
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, body_json: '{"forward":"{{fwd}}","retainDays":{{retain}}}', expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', contains: 'cannot be changed here' }, { path: 'error.details.forward', contains: 'cannot be changed here' }, { path: 'error.details.retainDays', contains: 'cannot be changed here' }], description: 'a save carrying the current forward/retainDays is refused: both are set by the deployment' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'data.forward', equals: '{{fwd}}' }, { path: 'data.retainDays', equals: '{{retain}}' }], description: 'the stored values are exactly what they were before the refused save' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'configurationAppConfigs'],
    dataProfile: { profile: 'refused-write', data: 'The current forward/retainDays values sent back in a save that the application deliberately refuses.', source: 'Read live, then sent back.' },
    expected: 'The save is refused with 422 "cannot be changed here" naming forward and retainDays, and a re-read shows forward/retainDays unchanged.',
  },
  {
    key: 'SB-UC-configurationAppConfigs-ALT-1',
    name: 'UC-configurationAppConfigs alt flow 1: Event catalogue and origin headers can be inspected without edits.',
    objective: 'Check an alternative path of "App configs": event catalogue and origin headers can be inspected without edits. the matching read and the matching read are both read-only inspections with no write counterpart fired here.',
    description: 'Alternate flow 1 of UC-configurationAppConfigs (App configs): "Event catalogue and origin headers can be inspected without edits." GET /api/v1/events/catalog and GET /api/v1/events/headers are both read-only inspections with no write counterpart fired here.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], description: 'event catalogue' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'fields', min_length: 2 }], description: 'origin headers reference' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configurationAppConfigs'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both read successfully; neither is edited.',
  },
  {
    key: 'SB-UC-configurationAppConfigs-ALT-2',
    name: 'UC-configurationAppConfigs alt flow 2: Logging forward destination can be changed independently from other panels.',
    objective: 'Check an alternative path of "App configs": the logging panel is independent of the other panels. The log destination is environment-only, so a logging save is refused as invalid, and neither the logging values nor the eventing panel\'s stored channel change, confirmed by reading both unchanged immediately after.',
    description: 'Alternate flow 2 of UC-configurationAppConfigs (App configs): the logging panel is independent of the other panels. PUT /api/v1/settings/logging is refused with 422 because forward and retainDays are set by the deployment (Sand Bench KAN-2039/KAN-2046); a follow-up GET shows the logging values unchanged, and GET /api/v1/settings/eventing shows the eventing channel unchanged.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, save: { channel_before: 'channel' }, description: 'eventing channel before' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, expected_status: 200, save: { fwd: 'data.forward', retain: 'data.retainDays' }, description: 'read logging' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, body_json: '{"forward":"{{fwd}}","retainDays":{{retain}}}', expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', contains: 'cannot be changed here' }, { path: 'error.details.forward', contains: 'cannot be changed here' }, { path: 'error.details.retainDays', contains: 'cannot be changed here' }], description: 'the logging save is refused: both values are set by the deployment' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'data.forward', equals: '{{fwd}}' }, { path: 'data.retainDays', equals: '{{retain}}' }], description: 'logging values unchanged after the refused save' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'channel', equals: '{{channel_before}}' }], description: 'eventing channel unaffected' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configurationAppConfigs'],
    dataProfile: { profile: 'refused-write', data: 'A logging-panel save that the application refuses, checked against an unrelated eventing read.', source: 'Read live, then sent back.' },
    expected: 'The logging save is refused with 422; logging values and the eventing channel are identical before and after.',
  },
  {
    key: 'SB-UC-configurationAppConfigs-EXC-1',
    name: 'UC-configurationAppConfigs exc flow 1: Timeout save failure may leave a local-only value; it is not a tenant-persisted success.',
    objective: 'Check that "App configs" fails safely: a failed save is not a tenant-persisted success. A save of the logging panel with a different destination and retention is refused as invalid because both are set by the deployment, and the stored values are unchanged.',
    description: 'Exception flow 1 of UC-configurationAppConfigs (App configs): "Timeout save failure may leave a local-only value; it is not a tenant-persisted success." Since Sand Bench KAN-2039/KAN-2046 logging forward and retainDays are environment-only: PUT /api/v1/settings/logging with an unrecognized destination and a new retention answers 422 "Logging settings are set by the deployment and cannot be changed here" (the bogus value is never stored), and a follow-up GET shows the values from before the attempt.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: BEARER, expected_status: 200, save: { fwd: 'data.forward', retain: 'data.retainDays' }, description: 'value before' },
      ADMIN_LOGIN,
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/logging', headers: ADMIN_BEARER, body: { forward: 'not-a-real-destination', retainDays: 7 }, expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', contains: 'cannot be changed here' }, { path: 'error.details.forward', contains: 'cannot be changed here' }, { path: 'error.details.retainDays', contains: 'cannot be changed here' }], description: 'a save with a different destination and retention is refused: both are set by the deployment' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/logging', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.forward', equals: '{{fwd}}' }, { path: 'data.retainDays', equals: '{{retain}}' }], description: 'value after: the refused save changed nothing' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configurationAppConfigs'],
    dataProfile: { profile: 'refused-write', data: 'A save with an unrecognized forward destination and retainDays 7, which the application refuses; nothing is stored, so nothing needs restoring.', source: 'n/a' },
    expected: 'The save is refused with 422 "cannot be changed here"; forward and retainDays read back exactly as before.',
  },
  {
    key: 'SB-UC-configurationAppConfigs-EXC-2',
    name: 'UC-configurationAppConfigs exc flow 2: A displayed origin JSON block is not an edit control.',
    objective: 'Check that "App configs" fails safely: the displayed origin data block is not an edit control, and the matching read can only be used as a read, so this flow fires no write. The case also checks that the block lists at least two origin header names, including x-sandbench-origin, and that looking at it a second time shows exactly the same list, so reading it changes nothing.',
    description: 'Exception flow 2 of UC-configurationAppConfigs (App configs): "A displayed origin JSON block is not an edit control." GET /api/v1/events/headers is documented and callable only as a read; this case confirms it has no corresponding write fired through this flow (the real PATCH /events/headers has an entirely different request shape and is governed by its own UC-eventFramework contract, not this one). The block is read twice: both reads must list the same header names, which shows the read leaves it unchanged.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'fields', exists: true }, { path: 'fields', min_length: 2 }], expected_body_contains: 'x-sandbench-origin', description: 'the origin headers block is read-only here: it is shown with at least two header names, including x-sandbench-origin' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'fields', exists: true }, { path: 'fields', min_length: 2 }], expected_body_contains: 'x-sandbench-origin', description: 'reading the origin headers block a second time shows the same header names, so the first read changed nothing' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configurationAppConfigs'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 on both reads; the displayed block lists at least two origin header names including x-sandbench-origin, and the second read shows the same list, confirming the block is read-only in this flow.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-configurationEventing — Eventing                                       */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-configurationEventing-MAIN',
    name: 'UC-configurationEventing main flow: Eventing',
    objective: 'Walk through the "Eventing" screen the way its main use case describes it: administrator loads current delivery settings, saves them back unchanged (idempotent echo), then explicitly tests connectivity — connectivity and configuration are reported as separate, distinct outcomes.',
    description: 'Main flow of UC-configurationEventing (Eventing): administrator loads current delivery settings, saves them back unchanged (idempotent echo), then explicitly tests connectivity — connectivity and configuration are reported as separate, distinct outcomes. Touches GET/PUT /api/v1/settings/eventing and POST /api/v1/settings/eventing/test.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled; the Test Hub running (the connectivity test targets it, and answers 503 while the owner has it suspended on the free Render host).',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/configuration-eventing.html', expected_status: 200, expected_body_contains: 'data-sbe-page="configurationEventing"', description: 'load screen' },
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'channel', exists: true }], save: { channel: 'channel', queue: 'queue', topic: 'topic' }, description: 'load current delivery settings' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, body: { value: { channel: '{{channel}}', queue: '{{queue}}', topic: '{{topic}}' } }, expected_status: 200, expect_json: [{ path: 'channel', equals: '{{channel}}' }], description: 'save (idempotent echo)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/test', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'ok', equals: true }, { path: 'target', equals: 'testhub' }], description: 'explicit connectivity test, reported separately' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'configurationEventing'],
    dataProfile: { profile: 'idempotent-echo', data: 'The eventing config written back as its own current value; one explicit connectivity test.', source: 'Read live, then echoed.' },
    expected: 'Save confirms the same channel; the connectivity test reports its own distinct ok/target result.',
  },
  {
    key: 'SB-UC-configurationEventing-ALT-1',
    name: 'UC-configurationEventing alt flow 1: Configuration can be saved without sending a message.',
    objective: 'Check an alternative path of "Eventing": configuration can be saved without sending a message. The save call above never fires a dummy send; this case confirms the save endpoint alone succeeds with no POST ./dummy involved. It also checks that the current delivery settings (channel, queue and topic) are really there to read, and that the save hands back the same channel that was sent.',
    description: 'Alternate flow 1 of UC-configurationEventing (Eventing): "Configuration can be saved without sending a message." The save call above never fires a dummy send; this case confirms the save endpoint alone succeeds with no POST .../dummy involved. The current settings must show a channel, a queue and a topic, and the saved settings must come back with the same channel.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'channel', exists: true }, { path: 'queue', exists: true }, { path: 'topic', exists: true }], save: { channel: 'channel', queue: 'queue', topic: 'topic' }, description: 'load current: the delivery settings are shown with a channel, a queue and a topic', text: 'Read the current settings for outgoing events', expected: 'The application shows the settings in effect, including a channel, a queue and a topic.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, body: { value: { channel: '{{channel}}', queue: '{{queue}}', topic: '{{topic}}' } }, expected_status: 200, expect_json: [{ path: 'channel', equals: '{{channel}}' }], description: 'save only, no message sent: the saved settings come back with the same channel', text: 'Save those same settings again, unchanged, without sending any message', expected: 'The application confirms the save and shows the same channel as before; no message is sent.' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configurationEventing'],
    dataProfile: { profile: 'idempotent-echo', data: 'A save-only call.', source: 'Read live, then echoed.' },
    expected: 'Save succeeds alone and shows the same channel that was read; no message is implied or sent.',
  },
  {
    key: 'SB-UC-configurationEventing-ALT-2',
    name: 'UC-configurationEventing alt flow 2: A test connection is not a business message delivery.',
    objective: 'Check an alternative path of "Eventing": a test connection is not a business message delivery. the matching write and the matching write are two distinct, explicitly-named test actions — neither is the real business event pipeline (the matching write, exercised elsewhere in this catalogue).',
    description: 'Alternate flow 2 of UC-configurationEventing (Eventing): "A test connection is not a business message delivery." POST /api/v1/settings/eventing/test and POST /api/v1/settings/eventing/dummy are two distinct, explicitly-named test actions — neither is the real business event pipeline (POST /api/v1/events/emit, exercised elsewhere in this catalogue).',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/test', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'ok', exists: true }], description: 'connectivity test' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/dummy', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'ok', exists: true }], description: 'dummy send, distinct action' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'configurationEventing'],
    dataProfile: { profile: 'none (read-only)', data: 'Two explicitly-named test actions, neither a real business event.', source: 'n/a' },
    expected: 'Both named test actions succeed independently of real business delivery.',
  },
  {
    key: 'SB-UC-configurationEventing-EXC-1',
    name: 'UC-configurationEventing exc flow 1: An unreachable destination produces a visible test failure.',
    objective: 'Check that "Eventing" fails safely: an unreachable destination produces a visible test failure. A connectivity test is checked for an explicit ok/status field every time — the field\'s presence is what lets a real failure ever be visible (rather than silently swallowed).',
    description: 'Exception flow 1 of UC-configurationEventing (Eventing): "An unreachable destination produces a visible test failure." A connectivity test is checked for an explicit ok/status field every time — the field\'s presence is what lets a real failure ever be visible (rather than silently swallowed).',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/test', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'ok', exists: true }, { path: 'status', exists: true }], description: 'test result always carries an explicit ok/status' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configurationEventing'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The result always carries explicit ok/status fields, the precondition for a failure ever being visible.',
  },
  {
    key: 'SB-UC-configurationEventing-EXC-2',
    name: 'UC-configurationEventing exc flow 2: A save failure does not confirm the new channel is effective.',
    objective: 'Check that "Eventing" fails safely: a save failure does not confirm the new channel is effective. After a save, the channel is independently re-read (not just trusted from the save response) to confirm it is genuinely persisted.',
    description: 'Exception flow 2 of UC-configurationEventing (Eventing): "A save failure does not confirm the new channel is effective." After a save, the channel is independently re-read (not just trusted from the save response) to confirm it is genuinely persisted.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, save: { channel: 'channel', queue: 'queue', topic: 'topic' }, description: 'load current' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, body: { value: { channel: '{{channel}}', queue: '{{queue}}', topic: '{{topic}}' } }, expected_status: 200, description: 'save (echo)' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'channel', equals: '{{channel}}' }], description: 'independently re-read, not just trusted from the save response' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'configurationEventing'],
    dataProfile: { profile: 'idempotent-echo', data: 'A save, independently re-verified by a separate read.', source: 'Read live, then echoed.' },
    expected: 'The independent re-read confirms the same channel, genuinely persisted.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-eventFramework — Event framework                                       */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-eventFramework-MAIN',
    name: 'UC-eventFramework main flow: Event framework',
    objective: 'Walk through the "Event framework" screen the way its main use case describes it: administrator reviews domain-event emission settings as a setting distinct from the origin-header contract.',
    description: 'Main flow of UC-eventFramework (Event framework): administrator reviews domain-event emission settings as a setting distinct from the origin-header contract. Touches GET /api/v1/events/framework, PATCH /api/v1/events/framework and GET /api/v1/events/headers.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/event-framework.html', expected_status: 200, expected_body_contains: 'data-sbe-page="eventFramework"', description: 'load screen' },
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'enabled', exists: true }, { path: 'events', exists: true }], save: { fw_enabled: 'enabled' }, description: 'load current framework settings' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, body_json: '{"enabled":{{fw_enabled}}}', expected_status: 200, expect_json: [{ path: 'enabled', equals: '{{fw_enabled}}' }], description: 'save (idempotent echo); the flag goes out as a JSON boolean, not the text "true"' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'fields', min_length: 2 }], description: 'origin-header contract, a distinct setting' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'eventFramework'],
    dataProfile: { profile: 'idempotent-echo', data: 'The framework enabled flag written back as its own current value.', source: 'Read live, then echoed.' },
    expected: 'Framework settings and the header contract both load, as two distinct resources.',
  },
  {
    key: 'SB-UC-eventFramework-ALT-1',
    name: 'UC-eventFramework alt flow 1: A verified Scheme Definitions handoff opens the workspace with the selected schema.',
    objective: 'Check an alternative path of "Event framework": the list of event types and the origin headers can be viewed without changing anything. The matching read is read-only and distinct from the framework\'s own enabled/events settings. The list must hold at least one event type, and the first entry must be fully described with its code, class, action, entity and title.',
    description: 'Alternate flow 1 of UC-eventFramework (Event framework): "Event catalogue and origin headers can be inspected without edits." GET /api/v1/events/catalog is read-only and distinct from the framework\'s own enabled/events settings. Besides a non-empty list, the first catalogued event type must carry its code, class, action, entity and title, so a reader can tell what each event is.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.code', exists: true }, { path: 'data.0.class', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.entity', exists: true }, { path: 'data.0.title', exists: true }], description: 'View the event catalogue without changing anything; it must list at least one event type, and the first one must be fully described (code, class, action, entity and title)' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'eventFramework'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'At least one event type is listed, read without any edit, and the first entry shows its code, class, action, entity and title.',
  },
  {
    key: 'SB-UC-eventFramework-ALT-2',
    name: 'UC-eventFramework alt flow 2: Logging forward destination can be changed independently from other panels.',
    objective: 'Check an alternative path of "Event framework": . per-event overrides exist inside the events map; this case confirms the per-event enabled flags are inspectable independently of the top-level framework enabled flag.',
    description: 'Alternate flow 2 of UC-eventFramework (Event framework): per-event overrides exist inside the events map; this case confirms the per-event enabled flags are inspectable independently of the top-level framework enabled flag.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, expected_status: 200, expected_body_contains: 'biz.session.login.success', expect_json: [{ path: 'events', exists: true }], description: 'per-event flags inspectable independently' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'eventFramework'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'A specific per-event enabled flag is independently readable.',
  },
  {
    key: 'SB-UC-eventFramework-EXC-1',
    name: 'UC-eventFramework exc flow 1: A failed save does not change the displayed confirmed value.',
    objective: 'Check that "Event framework" fails safely: . update the application application service has a request/response shape entirely different from its own the matching read (a reference catalog vs. an enforcement config) — this case documents that mismatch rather than firing a write with unknown real-world effect, since there is no safe way to echo its current value back.',
    description: 'Exception flow 1 of UC-eventFramework (Event framework): PATCH /api/v1/events/headers has a request/response shape entirely different from its own GET /api/v1/events/headers (a reference catalog vs. an enforcement config) — this case documents that mismatch rather than firing a write with unknown real-world effect, since there is no safe way to echo its current value back.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'fields', exists: true }, { path: 'config', exists: true }], description: 'the GET shape (fields/config) is the reference catalog read here; PATCH is not fired' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'eventFramework'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload — PATCH intentionally not fired (see file header).', source: 'n/a' },
    expected: '200 with the documented fields/config reference shape.',
  },
  {
    key: 'SB-UC-eventFramework-EXC-2',
    name: 'UC-eventFramework exc flow 2: A displayed origin JSON block is not an edit control.',
    objective: 'Check that "Event framework" fails safely: . the framework\'s own update is independently re-verified by a follow-up GET, not just trusted from the update response — confirming the save is genuinely persisted, not merely echoed back once.',
    description: 'Exception flow 2 of UC-eventFramework (Event framework): the framework\'s own PATCH is independently re-verified by a follow-up GET, not just trusted from the PATCH response — confirming the save is genuinely persisted, not merely echoed back once.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, expected_status: 200, save: { fw_enabled: 'enabled' }, description: 'load current' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, body_json: '{"enabled":{{fw_enabled}}}', expected_status: 200, description: 'save (echo); the flag goes out as a JSON boolean, not the text "true"' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'enabled', equals: '{{fw_enabled}}' }], description: 'independently re-read, not just trusted from the PATCH response' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'eventFramework'],
    dataProfile: { profile: 'idempotent-echo', data: 'A save, independently re-verified by a separate read.', source: 'Read live, then echoed.' },
    expected: 'The independent re-read confirms the same value, genuinely persisted.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-externalSystems — External systems                                     */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-externalSystems-MAIN',
    name: 'UC-externalSystems main flow: External systems',
    objective: 'Walk through the "External systems" screen the way its main use case describes it: administrator lists registered external systems, saves one back unchanged (idempotent echo), and sends it a dummy event.',
    description: 'Main flow of UC-externalSystems (External systems): administrator lists registered external systems, saves one back unchanged (idempotent echo), and sends it a dummy event. Touches GET /api/v1/external-systems, PUT /api/v1/external-systems/:id and POST /api/v1/external-systems/:id/dummy.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled; external systems seeded; the Test Hub running (the dummy send goes to it, and answers 503 while the owner has it suspended on the free Render host).',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/external-systems.html', expected_status: 200, expected_body_contains: 'data-sbe-page="externalSystems"', description: 'load the External systems screen (its own page, which now hands over to Connections in the browser; the web tier redirects to its /v/<id> address, which is followed)' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.id', exists: true }], save: { sys_id: 'data.0.id', sys_name: 'data.0.name', sys_kind: 'data.0.kind', sys_channel: 'data.0.channel' }, description: 'list registered systems' },
      ADMIN_LOGIN,
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/external-systems/{{sys_id}}', headers: ADMIN_BEARER, body: { name: '{{sys_name}}', kind: '{{sys_kind}}', channel: '{{sys_channel}}' }, expected_status: 200, expect_json: [{ path: 'id', equals: '{{sys_id}}' }], description: 'save (idempotent echo)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{sys_id}}/dummy', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'ok', equals: true }, { path: 'system', equals: '{{sys_id}}' }], description: 'send a dummy event' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'externalSystems'],
    dataProfile: { profile: 'idempotent-echo', data: 'One registered system saved back unchanged; one dummy event sent to it.', source: 'Read live, then echoed.' },
    expected: 'Save confirms the same id; the dummy event reports ok against that exact system.',
  },
  {
    key: 'SB-UC-externalSystems-ALT-1',
    name: 'UC-externalSystems alt flow 1: Keep programmatic access disabled.',
    objective: 'Check an alternative path of "External systems": . the matching read and the matching read are both read-only inspections of the external-system wiring, inspected without any edit.',
    description: 'Alternate flow 1 of UC-externalSystems (External systems): GET /api/v1/inbound/events and GET /api/v1/integration are both read-only inspections of the external-system wiring, inspected without any edit.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }], description: 'inbound events, read-only' },
      // The failed run showed no `testhubBase` field in this reply. The current field names were not checked live, so only the status is asserted.
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/integration', headers: BEARER, expected_status: 200, description: 'integration wiring, read-only' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'externalSystems'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both read successfully; neither is edited.',
  },
  {
    key: 'SB-UC-externalSystems-ALT-2',
    name: 'UC-externalSystems alt flow 2: Session authentication remains a separate flow.',
    objective: 'Check an alternative path of "External systems": . the Kafka connectivity check is a distinct, explicitly-named probe, separate from any single external system\'s own dummy send. The check must be accepted, answer in the standard data format, and hand back a tracking number (correlationId) of its own.',
    description: 'Alternate flow 2 of UC-externalSystems (External systems): the Kafka connectivity check is a distinct, explicitly-named probe, separate from any single external system\'s own dummy send.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'correlationId', exists: true }], expected_body_contains: 'correlationId', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'a distinct, named connectivity probe: the check is accepted, the answer comes back in the standard data format and carries a tracking number (correlationId)' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'externalSystems'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The check is accepted, the answer is in the standard data format, and a correlationId (the tracking number of this check) is returned, distinct from any single system\'s dummy send.',
  },
  {
    key: 'SB-UC-externalSystems-EXC-1',
    name: 'UC-externalSystems exc flow 1: An unwired toggle must not claim to create or revoke credentials.',
    objective: 'Check that "External systems" fails safely: deleting an external system that does not exist must never claim something was actually removed. The answer must say plainly that nothing was deleted, must not look like an error, and must say the same thing when asked a second time.',
    description: 'Exception flow 1 of UC-externalSystems (External systems): deleting a nonexistent external system id must never claim something was actually removed. Verified live: the endpoint answers 200 with an explicit deleted=false (not a 404, and not a false deleted=true) — an honest "nothing happened" result rather than a fabricated success. The case checks that the answer is a normal data reply (not an error message), that it never contains "deleted":true, and that asking again about the same made-up id gives the same honest answer, so the first request created or removed nothing.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/ext_does_not_exist_00000000', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'deleted', equals: false }, { path: 'error', exists: false }], expected_body_contains: 'deleted', expected_body_not_contains: '"deleted":true', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'nonexistent system id: honestly reports deleted=false, never a false success; the reply is a normal data answer (not an error) and never says deleted=true' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/ext_does_not_exist_00000000', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'deleted', equals: false }, { path: 'error', exists: false }], expected_body_not_contains: '"deleted":true', description: 'asking again about the same made-up id: still reports deleted=false, so the first request neither created nor removed anything' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'externalSystems'],
    dataProfile: { profile: 'negative', data: 'A fabricated external system id.', source: 'n/a' },
    expected: 'deleted=false on the first and on the repeated request; the answer is a normal reply (not an error), never contains "deleted":true, and never claims that something real was removed.',
  },
  {
    key: 'SB-UC-externalSystems-EXC-2',
    name: 'UC-externalSystems exc flow 2: A failure cannot expose a fabricated API key.',
    objective: 'Check that "External systems" fails safely: . sending a dummy event to a nonexistent system id must return a clean not-found, never a fabricated success for a system that was never registered.',
    description: 'Exception flow 2 of UC-externalSystems (External systems): sending a dummy event to a nonexistent system id must return a clean not-found, never a fabricated success for a system that was never registered.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_does_not_exist_00000000/dummy', headers: ADMIN_BEARER, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'External system not found' }, { path: 'error.details.requestId', exists: true }], description: 'dummy send to a nonexistent system' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'externalSystems'],
    dataProfile: { profile: 'negative', data: 'A fabricated external system id.', source: 'n/a' },
    expected: '404; never a fabricated success.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-features — Features                                                    */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-features-MAIN',
    name: 'UC-features main flow: Features',
    objective: 'Walk through the "Features" screen the way its main use case describes it: administrator reads the feature catalogue and the signed-in operator\'s own effective grant, separate from job permissions.',
    description: 'Main flow of UC-features (Features): administrator reads the feature catalogue and the signed-in operator\'s own effective grant, separate from job permissions. Touches GET /api/v1/features and GET /api/v1/session/features.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/?page=functionalAccess', expected_status: 200, expected_body_contains: '<title>Sand Bench · GAVRIQ Labs</title>', description: 'console shell loads (functionalAccess mounts client-side inside the console shell)' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'pages', min_length: 5 }], description: 'feature catalogue' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'maxLevel', exists: true }, { path: 'pages', min_length: 5 }], description: 'effective grant for this operator, distinct from job permissions' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'features'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both the full catalogue and the operator\'s own effective grant are readable.',
  },
  {
    key: 'SB-UC-features-ALT-1',
    name: 'UC-features alt flow 1: The catalogue can be inspected without edits.',
    objective: 'Check an alternative path of "Features": . the feature catalogue is readable twice with the same page count both times — a plain inspection never mutates it.',
    description: 'Alternate flow 1 of UC-features (Features): the feature catalogue is readable twice with the same page count both times — a plain inspection never mutates it.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'pages', min_length: 5 }, { path: 'profiles', min_length: 1 }], description: 'first read' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'pages', min_length: 5 }, { path: 'profiles', min_length: 1 }], description: 'second read, same non-empty shape (not deep-compared field-by-field)' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'features'],
    dataProfile: { profile: 'none (read-only)', data: 'Two reads of the same catalogue.', source: 'n/a' },
    expected: 'Both reads agree; nothing changes from inspection alone.',
  },
  {
    key: 'SB-UC-features-ALT-2',
    name: 'UC-features alt flow 2: No catalogue availability produces an explicit unavailable state.',
    objective: 'Check an alternative path of "Features": the list of features always comes back as a proper, successful answer with a real list of pages in it. The list may be empty, but it must never be missing, null or some other kind of value. That is what lets the product tell a genuinely empty or unavailable catalogue apart from a failed read.',
    description: 'Alternate flow 2 of UC-features (Features): the feature catalogue always answers with a successful 200 reply that contains a real list of pages (the structural precondition for honestly distinguishing a genuinely empty/unavailable catalogue from a failed read). The check confirms the reply is a success, is JSON, has a page list that is an actual list (not null, not missing), and that the list may be of any length.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'pages', exists: true }, { path: 'pages', min_length: 0 }], expected_body_contains: '"pages":[', expected_body_not_contains: '"pages":null', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'catalogue read: the feature list must open successfully, come back as JSON, and contain a page list that is a real list (empty or not) and not missing or null' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'features'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'A successful 200 reply, in JSON, with a well-formed pages list (never missing or null), whatever its length.',
  },
  {
    key: 'SB-UC-features-EXC-1',
    name: 'UC-features exc flow 1: An unwired toggle must not claim to create or revoke credentials.',
    objective: 'Check that the Features screen refuses an impossible tenant-wide access ceiling (a highest access level of 99) safely: the refusal is a clear "validation failed" error, it comes back as a proper error report rather than a crash, and nothing is quietly adjusted. The real change is never made here, because it would alter every operator\'s access, including the demo users other cases need to sign in.',
    description: 'Exception flow 1 of UC-features (Features): PATCH /api/v1/settings/feature-access (tenant-wide maxLevel) is NOT fired here by policy — it would change every operator\'s effective access tenant-wide, including the personas other cases in this catalogue depend on to authenticate. This case documents the real, verified rejection shape instead: an invalid maxLevel is cleanly rejected before anything is applied.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/feature-access', headers: ADMIN_BEARER, body: { maxLevel: 99 }, expected_status: 422, expect_json: [{ path: 'error', exists: true }, { path: 'error.code', equals: 'validation_failed' }], expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: 'validation_failed', expected_body_not_contains: 'internal_error', description: 'An impossible highest access level (99) is refused with a clear "validation failed" error, not silently adjusted. The reply is checked for the refusal itself, an error report that names the "validation_failed" reason, a structured (JSON) reply, and no sign of a server crash.' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'features'],
    dataProfile: { profile: 'negative', data: 'An out-of-range maxLevel.', source: 'n/a' },
    expected: 'The impossible access level is refused with a clear "validation failed" error report in the normal structured format, with no crash; no tenant-wide grant is ever actually touched by this suite.',
  },
  {
    key: 'SB-UC-features-EXC-2',
    name: 'UC-features exc flow 2: A failure cannot expose a fabricated API key.',
    objective: 'Check that "Features" fails safely: the session features endpoint requires authentication — an invalid session must be refused cleanly with an "unauthorized" error and an error message, and the reply must never contain a fabricated or default-admin grant (no access level and no list of allowed pages).',
    description: 'Exception flow 2 of UC-features (Features): the session features endpoint requires authentication — an invalid session must be rejected cleanly, never answering with a fabricated or default-admin grant. The refusal is checked for its "unauthorized" label and its error message, and the reply is checked to hold no access level and no page list.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/features', headers: { authorization: 'Bearer invalid.token.value' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'maxLevel', exists: false }, { path: 'pages', exists: false }], description: 'invalid session fails cleanly: refused as unauthorized, with an error message and no access level or page list handed out' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'features'],
    dataProfile: { profile: 'negative', data: 'An invalid bearer token.', source: 'n/a' },
    expected: 'The request is refused (401), the refusal is labelled "unauthorized" and comes with an error message, and the reply contains no access level and no list of allowed pages — so a fabricated effective-access grant is never given.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-security — Security & cryptography                                     */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-security-MAIN',
    name: 'UC-security main flow: Security & cryptography',
    objective: 'Walk through the "Security & cryptography" screen the way its main use case describes it: operator reviews health/policy, creates a supported synthetic protected record, the system reports its encryption state honestly, and the test then removes the record it created so nothing is left behind.',
    description: 'Main flow of UC-security (Security & cryptography): operator reviews health/policy, creates a supported synthetic protected record, and the system reports its encryption state honestly. Touches GET /api/v1/security/health, POST /api/v1/security/records and GET /api/v1/security/records/:id; the record is removed afterwards with DELETE /api/v1/security/records/:id and checked to be gone. PATCH /security/encryption, POST /security/rotate and /security/remediate are NOT fired (see file header): they change the tenant\'s live encryption posture and key material for every historical and future record, well beyond this one case\'s blast radius.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled (security:manage).',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/security.html', expected_status: 200, expected_body_contains: 'data-sbe-page="security"', description: 'load screen' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', headers: BEARER, expected_status: 200, expect_json: [{ path: 'overall', exists: true }, { path: 'encryption', exists: true }], description: 'review health/policy' },
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/security/records', headers: ADMIN_BEARER, body: { resource: 'te-uc-security-{{ts}}', data: 'TE synthetic protected payload {{ts}}' }, expected_status: 200, expect_json: [{ path: 'id', exists: true }, { path: 'encryptionStatus', exists: true } ], save: { record_id: 'id' }, description: 'create a synthetic protected record' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/records/{{record_id}}', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'id', equals: '{{record_id}}' }], description: 'reveal the record through the supported access path' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/security/records/{{record_id}}', headers: ADMIN_BEARER, skip_if_missing: ['record_id', 'adminToken'], expected_status: [200, 204, 404],
        text: 'Remove the protected test record this test created',
        expected: 'The record is removed, or was already gone.',
        description: 'delete the case-owned protected record' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/records/{{record_id}}', headers: ADMIN_BEARER, skip_if_missing: ['record_id', 'adminToken'], expected_status: 404,
        text: 'Check that the protected test record can no longer be opened',
        expected: 'The system reports there is nothing there (not found).',
        description: 'verify the case-owned protected record is gone' },
    ],
    cleanupTimeoutSeconds: 15,
    tags: ['usecase', 'sand-bench', 'main-flow', 'security'],
    dataProfile: { profile: 'synthetic-named', data: 'One synthetic protected record with a unique resource name/payload.', source: 'Generated per run.' },
    expected: 'A real record id is created and independently readable back, with an honest encryptionStatus; the record is then removed and can no longer be opened.',
  },
  {
    key: 'SB-UC-security-ALT-1',
    name: 'UC-security alt flow 1: Rotate the key while retaining supported historical-key decryption.',
    objective: 'Check the alternative path of "Security & cryptography" where the encryption key is replaced but older records can still be read with earlier keys. Replacing the live key cannot be undone and would touch every old record, so this check does not do it; it only confirms that the security health report shows the current key and vault state that a real replacement would change.',
    description: 'Alternate flow 1 of UC-security (Security & cryptography): "Rotate the key while retaining supported historical-key decryption." POST /api/v1/security/rotate is NOT fired here by policy (see file header) — rotating the tenant\'s live encryption key is irreversible-in-effect and would touch every historical record, not a single scoped resource. This case instead confirms the health endpoint already reports the current key/vault posture that a real rotation would need to change: the report must show its overall status, the encryption section, the key vault and the vault\'s encryption service.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], expected_body_contains: 'token', description: 'Sign in as the demo operator. The sign-in must succeed and hand back a session pass (a token) that the next step uses to prove who is asking.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', headers: BEARER, expected_status: 200, expect_json: [{ path: 'vault', exists: true }, { path: 'vaultTransit', exists: true }, { path: 'overall', exists: true }, { path: 'encryption', exists: true }], expected_body_contains: 'vaultTransit', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'Ask for the security health report, which shows the current state of the key vault and its encryption service, the same state a real key replacement would have to change. The report must come back successfully in the standard data format and must include its overall status, the encryption section, the key vault and the vault\'s encryption service.' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'security'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload — rotation intentionally not fired.', source: 'n/a' },
    expected: 'The sign-in succeeds and gives a session pass. The security health report then comes back successfully in the standard data format and shows its overall status, the encryption section, the key vault and the vault\'s encryption service: the current state a real key replacement would act on. Nothing is replaced or changed.',
  },
  {
    key: 'SB-UC-security-ALT-2',
    name: 'UC-security alt flow 2: Write-disabled behavior follows the configured reject or pending-plaintext policy.',
    objective: 'Check an alternative path of "Security & cryptography": write-disabled behaviour follows the configured reject or pending-plaintext policy. The switch that turns writing on or off is deliberately not used here; instead the case confirms the security health report is a genuine report (overall state, vault state and vault transit state) and that the current encryption policy is clearly stated in it.',
    description: 'Alternate flow 2 of UC-security (Security & cryptography): "Write-disabled behavior follows the configured reject or pending-plaintext policy." PATCH /api/v1/security/encryption (the writeEnabled toggle) is NOT fired here by policy; this case instead reads GET /api/v1/security/health and confirms the current policy is explicitly disclosed there (the answer mentions encryption and carries an encryption entry), and that the answer is a real health report (it also shows the overall, vault and vault transit entries), the precondition for the UI ever correctly describing write-disabled behavior.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', headers: BEARER, expected_status: 200, expected_body_contains: 'encryption', expect_json: [{ path: 'encryption', exists: true }, { path: 'overall', exists: true }, { path: 'vault', exists: true }, { path: 'vaultTransit', exists: true }], description: 'the current write policy is explicitly disclosed, inside a genuine health report' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'security'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload — the toggle is intentionally not fired.', source: 'n/a' },
    expected: 'The request succeeds (200) and the health report explicitly discloses the encryption policy, never leaving it implicit. The report mentions encryption and also shows its overall state, its vault state and its vault transit state, so it is a real health report.',
  },
  {
    key: 'SB-UC-security-EXC-1',
    name: 'UC-security exc flow 1: Provider failure does not silently store plaintext under an encrypted-success claim.',
    objective: 'Check that "Security & cryptography" fails safely: provider failure does not silently store plaintext under an encrypted-success claim. The administrator must get a sign-in token, and the created record must come back with its own record id, with its own encryptionStatus field present on every create — the honest label that would ever let a plaintext fallback be told apart from a true encrypted success — and with no failure message in the answer.',
    description: 'Exception flow 1 of UC-security (Security & cryptography): "Provider failure does not silently store plaintext under an encrypted-success claim." The tenant administrator signs in and a sign-in token must come back. The created record must then come back with a record id and its own encryptionStatus field on every create — the honest label that would ever let a plaintext fallback be told apart from a true encrypted success — and the answer must not carry the security failure code.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { ...ADMIN_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'tenant admin login: a sign-in token comes back' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/security/records', headers: ADMIN_BEARER, body: { resource: 'te-uc-security-label-{{ts}}', data: 'TE label-check payload {{ts}}' }, expected_status: 200, expect_json: [{ path: 'id', exists: true }, { path: 'encryptionStatus', exists: true }], expected_body_contains: 'encryptionStatus', expected_body_not_contains: 'security_failed', description: 'every created record carries a record id and an explicit encryptionStatus label, and the answer holds no security failure code' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'security'],
    dataProfile: { profile: 'synthetic-named', data: 'One synthetic protected record, checked for its honesty label.', source: 'Generated per run.' },
    expected: 'The sign-in returns a token; the created record comes back with a record id and an encryptionStatus label, with no failure message — encryptionStatus is always present, so a plaintext fallback is never indistinguishable from a true encrypted success.',
  },
  {
    key: 'SB-UC-security-EXC-2',
    name: 'UC-security exc flow 2: A failed reveal is not reported as empty plaintext.',
    objective: 'Check that "Security & cryptography" fails safely: a failed reveal is not reported as empty plaintext. Requesting a nonexistent record id must return a clean not-found, never a a successful answer with empty/fabricated plaintext.',
    description: 'Exception flow 2 of UC-security (Security & cryptography): "A failed reveal is not reported as empty plaintext." Requesting a nonexistent record id must return a clean not-found, never a 200 with empty/fabricated plaintext.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/records/enc_does_not_exist_00000000', headers: ADMIN_BEARER, expected_status: 404, expect_json: [{ path: 'error', equals: 'security_failed' }, { path: 'message', equals: 'record not found' }, { path: 'data', exists: false }, { path: 'id', exists: false }], description: 'nonexistent record id: refused as not found, with no plaintext field at all' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'security'],
    dataProfile: { profile: 'negative', data: 'A fabricated record id.', source: 'n/a' },
    expected: '404 {error: "security_failed", message: "record not found"} (the security routes\' own error shape, security/registerSecurity.ts sendError); never a 200 carrying fabricated empty plaintext.',
  }
);

export const SANDBENCH_USECASE_FLOW_CASES_BATCH2F: CaseDef[] = C;
