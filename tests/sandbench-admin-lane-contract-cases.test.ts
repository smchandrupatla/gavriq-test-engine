import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';

// KAN-2548 / KAN-2391 / KAN-2439: the Sand Bench Application Configuration routes (event framework, event
// headers and catalogue, application events, eventing settings, logging save, naming, list boxes, and the outbound
// connection probes) answer 403 "Missing permission admin:tenant" to the engine-operator account. The catalogue
// cases that call them must sign in on the administrator lane ({{admin_username}} / saved as adminToken) and send
// that bearer token on exactly those calls. Reads an ordinary operator may make stay on the operator lane.

const CASE_KEYS = [
  'SB-UC-eventFramework-MAIN', 'SB-UC-eventFramework-ALT-1', 'SB-UC-eventFramework-ALT-2',
  'SB-UC-eventFramework-EXC-1', 'SB-UC-eventFramework-EXC-2',
  'SB-UC-externalSystems-MAIN', 'SB-UC-externalSystems-ALT-2', 'SB-UC-externalSystems-EXC-2',
  'SB-UC-configurationAppConfigs-ALT-1', 'SB-UC-configurationAppConfigs-ALT-2',
  'SB-UC-configurationAppConfigs-EXC-1', 'SB-UC-configurationAppConfigs-EXC-2',
  'SB-UC-applicationEvents-MAIN', 'SB-UC-applicationEvents-ALT-1', 'SB-UC-applicationEvents-EXC-2',
  'SB-UC-LIST-BOXES-PUBLISHED',
  'SB-UC-naming-MAIN', 'SB-UC-naming-ALT-1', 'SB-UC-naming-ALT-2', 'SB-UC-naming-EXC-1', 'SB-UC-naming-EXC-2',
  'SB-UC-EVENTS-HEADERS-CONTRACT',
  'SB-UC-configuration-ALT-2', 'SB-UC-configuration-EXC-1',
  'SB-UC-configurationEventing-MAIN', 'SB-UC-configurationEventing-ALT-1', 'SB-UC-configurationEventing-ALT-2',
  'SB-UC-configurationEventing-EXC-1', 'SB-UC-configurationEventing-EXC-2',
] as const;

/** Routes that need admin:tenant, taken from the Sand Bench route guards (requireTenantAdmin / access.can('admin:tenant')). */
const ADMIN_ONLY: Array<[method: string, pattern: RegExp]> = [
  ['GET', /^\/api\/v1\/events$/],
  ['GET', /^\/api\/v1\/events\/(framework|headers|catalog)$/],
  ['PATCH', /^\/api\/v1\/events\/(framework|headers)$/],
  ['GET', /^\/api\/v1\/settings\/eventing$/],
  ['PUT', /^\/api\/v1\/settings\/eventing$/],
  ['PATCH', /^\/api\/v1\/settings\/eventing$/],
  ['POST', /^\/api\/v1\/settings\/eventing\/(test|dummy)$/],
  ['PUT', /^\/api\/v1\/settings\/logging$/],
  ['PATCH', /^\/api\/v1\/settings\/use-cases$/],
  ['GET', /^\/api\/v1\/naming$/],
  ['GET', /^\/api\/v1\/naming-conventions$/],
  ['POST', /^\/api\/v1\/naming\/preview$/],
  ['GET', /^\/api\/v1\/list-boxes$/],
  ['PUT', /^\/api\/v1\/external-systems\/[^/]+$/],
  ['POST', /^\/api\/v1\/external-systems\/[^/]+\/dummy$/],
  ['POST', /^\/api\/v1\/external-systems\/kafka\/connectivity-check$/],
];

function find(key: string): any {
  const c = (SANDBENCH_ALL_CASES as any[]).find((x) => x.key === key);
  assert.ok(c, `case ${key} exists`);
  return c;
}
const pathOf = (s: any) => String(s.url || '').replace('{{api}}', '').split('?')[0] ?? '';
const isAdminOnly = (s: any) => s.action === 'request' && ADMIN_ONLY.some(([m, re]) => m === String(s.method).toUpperCase() && re.test(pathOf(s)));
const isLogin = (s: any) => s.action === 'request' && /\/api\/v1\/session\/login$/.test(pathOf(s));
const loginUser = (s: any) => String(s.body?.username || '');

for (const key of CASE_KEYS) {
  test(`${key}: every administrator-only call signs in on the administrator lane`, () => {
    const steps: any[] = find(key).steps;
    const adminSteps = steps.filter(isAdminOnly);
    assert.ok(adminSteps.length > 0, 'the case calls at least one administrator-only route');

    for (const s of adminSteps) {
      const at = steps.indexOf(s);
      assert.equal(s.headers?.authorization, 'Bearer {{adminToken}}', `step ${at + 1} (${s.method} ${pathOf(s)}) sends the administrator token`);
      const login = steps.slice(0, at).filter(isLogin).filter((l) => loginUser(l) === '{{admin_username}}' && l.save?.adminToken === 'token');
      assert.ok(login.length > 0, `step ${at + 1} (${s.method} ${pathOf(s)}) is preceded by an administrator sign-in saving adminToken`);
    }
  });

  test(`${key}: no operator sign-in is left without an operator call, and no operator token reaches an administrator-only call`, () => {
    const steps: any[] = find(key).steps;
    const operatorLogin = steps.some((s) => isLogin(s) && loginUser(s) === '{{username}}' && s.save?.token === 'token');
    const usesOperatorToken = steps.some((s) => s.headers?.authorization === 'Bearer {{token}}');
    if (operatorLogin) assert.ok(usesOperatorToken, 'an operator sign-in is only kept for steps that use it');
    for (const s of steps.filter(isAdminOnly)) assert.notEqual(s.headers?.authorization, 'Bearer {{token}}');
  });
}

test('the list names exactly the 29 contract cases of KAN-2548', () => {
  assert.equal(new Set(CASE_KEYS).size, 29);
});
