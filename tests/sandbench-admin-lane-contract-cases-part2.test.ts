import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';

// KAN-2548 / KAN-2391 / KAN-2439, part 2. Part 1 (tests/sandbench-admin-lane-contract-cases.test.ts) moved 29 cases
// onto the administrator lane. These cases call the same family of Application Configuration routes (and the
// connection routes that need admin:tenant too: save, delete, send) while signed in as the engine operator, so on the
// hosted app they answer 403 "Missing permission admin:tenant". Every step that calls such a route — in the case's
// steps and in its cleanup — must sign in on the administrator lane ({{admin_username}}, saved as adminToken) and send
// that token. Steps an ordinary operator may take stay on the operator lane.

const CASE_KEYS = [
  // generated from sandbench-route-baseline.json (the route's `access` decides who signs in)
  'SB-API-GET-EVENTS', 'SB-API-GET-EVENTS-FRAMEWORK', 'SB-API-GET-EVENTS-HEADERS', 'SB-API-GET-LIST-BOXES',
  'SB-API-GET-NAMING', 'SB-API-GET-NAMING-CONVENTIONS', 'SB-API-GET-SETTINGS-EVENTING',
  // same two generated cases for the two other administrator-only event reads, found in the same sweep
  'SB-API-GET-EVENTS-CATALOG', 'SB-API-GET-EVENTS-EXPORT',
  // hand-written, sandbench-cases.ts
  'SB-CP-LOGIN-EVENTS-ENABLED-IN-FRAMEWORK', 'SB-DR-OPTIONAL-KAFKA-PROXY-DOES-NOT-DEGRADE-API-HEALTH',
  'SB-INT-EXTERNAL-SYSTEM-DUMMY-PING', 'SB-INT-KAFKA-CONNECTIVITY-CHECK-DEGRADES-CLEANLY', 'SB-RU-SOURCE-FORMAT-LISTBOX-STABLE',
  // event emission, sandbench-event-roundtrip-cases.ts
  'SBE-EV-BIZ-CASE-CREATED', 'SBE-EV-BIZ-CONSOLE-BOOTSTRAP', 'SBE-EV-BIZ-DATASET-CREATED', 'SBE-EV-BIZ-EVENTING-CONFIGURED',
  'SBE-EV-BIZ-FILE-GENERATED', 'SBE-EV-BIZ-RULE-CREATED', 'SBE-EV-BIZ-RUN-COMPLETED', 'SBE-EV-BIZ-RUN-REJECTED',
  'SBE-EV-BIZ-RUN-STARTED', 'SBE-EV-BIZ-SCHEMA-UPLOADED', 'SBE-EV-BIZ-SESSION-LOGIN-FAILURE',
  'SBE-EV-BIZ-SESSION-LOGIN-SUCCESS', 'SBE-EV-BIZ-SUITE-CREATED',
  'SBE-EV-TEC-DELIVERY-SIMULATED', 'SBE-EV-TEC-DELIVERY-SUCCEEDED', 'SBE-EV-TEC-INBOUND-ACCEPTED',
  // portal round trips and resilience
  'SBE-RES-DISPATCH-FATAL-RETRIES-THEN-ROLLBACK',
  'SBE-RT-API-END-TO-END', 'SBE-RT-FTP-END-TO-END', 'SBE-RT-KAFKA-END-TO-END', 'SBE-RT-MQ-END-TO-END',
] as const;

/** Routes that need admin:tenant, taken from the Sand Bench route guards (requireTenantAdmin / canRunOutbound / access.can('admin:tenant')). */
const ADMIN_ONLY: Array<[method: string, pattern: RegExp]> = [
  ['GET', /^\/api\/v1\/events$/],
  ['GET', /^\/api\/v1\/events\/(framework|headers|catalog|export)$/],
  ['GET', /^\/api\/v1\/settings\/eventing$/],
  ['PUT', /^\/api\/v1\/settings\/eventing$/],
  ['PATCH', /^\/api\/v1\/settings\/eventing$/],
  ['GET', /^\/api\/v1\/naming$/],
  ['GET', /^\/api\/v1\/naming-conventions$/],
  ['GET', /^\/api\/v1\/list-boxes$/],
  ['PUT', /^\/api\/v1\/external-systems\/[^/]+$/],
  ['DELETE', /^\/api\/v1\/external-systems\/[^/]+$/],
  ['POST', /^\/api\/v1\/external-systems\/[^/]+\/(dummy|send|probe)$/],
  ['POST', /^\/api\/v1\/external-systems\/kafka\/connectivity-check$/],
];

function find(key: string): any {
  const c = (SANDBENCH_ALL_CASES as any[]).find((x) => x.key === key);
  assert.ok(c, `case ${key} exists`);
  return c;
}
const pathOf = (s: any) => String(s.url || '').replace('{{api}}', '').split('?')[0] ?? '';
const isRequest = (s: any) => s.action === 'request';
const isAdminOnly = (s: any) => isRequest(s) && ADMIN_ONLY.some(([m, re]) => m === String(s.method).toUpperCase() && re.test(pathOf(s)));
const isLogin = (s: any) => isRequest(s) && /\/api\/v1\/session\/login$/.test(pathOf(s));
const loginUser = (s: any) => String(s.body?.username || '');
const isAdminLogin = (s: any) => isLogin(s) && loginUser(s) === '{{admin_username}}' && s.save?.adminToken === 'token';
const isOperatorLogin = (s: any) => isLogin(s) && loginUser(s) === '{{username}}' && s.save?.token === 'token';
const ADMIN = 'Bearer {{adminToken}}';
const OPERATOR = 'Bearer {{token}}';

for (const key of CASE_KEYS) {
  test(`${key}: every administrator-only call signs in on the administrator lane`, () => {
    const c = find(key);
    const steps: any[] = c.steps;
    const cleanup: any[] = c.cleanupSteps ?? [];
    const adminSteps = [...steps, ...cleanup].filter(isAdminOnly);
    assert.ok(adminSteps.length > 0, 'the case calls at least one administrator-only route');

    for (const s of adminSteps) {
      assert.equal(s.headers?.authorization, ADMIN, `${s.method} ${pathOf(s)} sends the administrator token`);
    }
    // The sign-in must come before the first main step that needs it; cleanup relies on the main steps' sign-in.
    for (const s of adminSteps.filter((x) => steps.includes(x))) {
      const at = steps.indexOf(s);
      assert.ok(steps.slice(0, at).some(isAdminLogin), `step ${at + 1} (${s.method} ${pathOf(s)}) is preceded by an administrator sign-in saving adminToken`);
    }
    if (adminSteps.some((x) => cleanup.includes(x))) assert.ok(steps.some(isAdminLogin), 'cleanup that needs the administrator token is preceded by the case\'s administrator sign-in');
  });

  test(`${key}: only administrator-only calls carry the administrator token; an operator sign-in is kept only for operator calls`, () => {
    const c = find(key);
    const steps: any[] = c.steps;
    const all = [...steps, ...(c.cleanupSteps ?? [])];
    for (const s of all.filter((x) => x.headers?.authorization === ADMIN)) {
      assert.ok(isAdminOnly(s), `${s.method} ${pathOf(s)} is an operator-permitted call and must stay on the operator lane`);
    }
    for (const s of all.filter(isAdminOnly)) assert.notEqual(s.headers?.authorization, OPERATOR);
    if (steps.some(isOperatorLogin)) assert.ok(all.some((s) => s.headers?.authorization === OPERATOR), 'an operator sign-in is only kept for steps that use it');
    if (all.some((s) => s.headers?.authorization === OPERATOR)) assert.ok(steps.some(isOperatorLogin), 'operator calls are preceded by an operator sign-in');
  });
}

test('the route baseline lists the administrator-only reads as administrator-only, so their generated cases sign in as the administrator', () => {
  const file = fileURLToPath(new URL('../apps/api/src/catalog/sandbench-route-baseline.json', import.meta.url));
  const baseline = JSON.parse(readFileSync(file, 'utf8')) as { routes: Array<{ method: string; path: string; access: string }> };
  for (const path of ['/api/v1/events', '/api/v1/events/catalog', '/api/v1/events/export', '/api/v1/events/framework', '/api/v1/events/headers',
    '/api/v1/list-boxes', '/api/v1/naming', '/api/v1/naming-conventions', '/api/v1/settings/eventing']) {
    const row = baseline.routes.find((r) => r.method === 'GET' && r.path === path);
    assert.ok(row, `GET ${path} is in the baseline`);
    assert.equal(row!.access, 'admin', `GET ${path}`);
  }
});

test('SBE-EV-BIZ-EVENTING-CONFIGURED: the settings are saved by the administrator, so {{event_actor_id}} (the person the event must name) is the administrator', () => {
  const steps: any[] = find('SBE-EV-BIZ-EVENTING-CONFIGURED').steps;
  const adminAt = steps.findIndex(isAdminLogin);
  assert.ok(adminAt >= 0);
  assert.equal(steps[adminAt].save.event_actor_id, 'user.id', 'the administrator sign-in keeps the administrator\'s user id as the actor');
  const patchAt = steps.findIndex((s) => isRequest(s) && s.method === 'PATCH' && pathOf(s) === '/api/v1/settings/eventing');
  assert.ok(adminAt < patchAt, 'the administrator sign-in comes before the save');
  // no operator sign-in may come after it and replace the actor
  assert.ok(!steps.slice(adminAt + 1).some(isOperatorLogin) && !steps.slice(adminAt + 1).some((s) => s.save?.event_actor_id), 'nothing after the administrator sign-in replaces the actor');
  const search = steps.find((s) => isRequest(s) && pathOf(s) === '/api/v1/events');
  const match = search.expect_json[0].some;
  assert.equal(match.eventCode, 'biz.eventing.configured');
  assert.equal(match['actor.userId'], '{{event_actor_id}}');
});

test('the other SBE-EV cases still look for the operator who acted, not for the administrator who reads the log', () => {
  for (const key of ['SBE-EV-BIZ-CONSOLE-BOOTSTRAP', 'SBE-EV-BIZ-DATASET-CREATED', 'SBE-EV-BIZ-RULE-CREATED', 'SBE-EV-BIZ-RUN-COMPLETED']) {
    const search = (find(key).steps as any[]).find((s) => isRequest(s) && pathOf(s) === '/api/v1/events');
    assert.equal(search.expect_json[0].some['actor.userId'], '{{event_actor_id}}', key);
  }
});

test('the list names exactly the 33 cases of KAN-2548 part 2 plus the two sibling event reads', () => {
  assert.equal(new Set(CASE_KEYS).size, 35);
});
