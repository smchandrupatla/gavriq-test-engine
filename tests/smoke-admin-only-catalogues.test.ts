import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_CASES } from '../apps/api/src/catalog/sandbench-cases.js';

// KAN-2391 / KAN-2439: the Sand Bench Event catalogue and Naming conventions are Application
// Configuration screens, administrators only. The deployed-surface smoke cases for them must sign in
// as the administrator and send that bearer token; an anonymous call or an ordinary operator gets
// 401 or 403 by design, which is not a product failure.
function find(key: string): any {
  const c = (SANDBENCH_CASES as any[]).find(x => x.key === key);
  assert.ok(c, `case ${key} exists`);
  return c;
}

for (const [key, url] of [
  ['SB-SMOKE-EVENTS-CATALOG', '/api/v1/events/catalog'],
  ['SB-SMOKE-NAMING-CONVENTIONS', '/api/v1/naming-conventions'],
  ['SB-REG-EVENT-CATALOG-ENTRY-SHAPE', '/api/v1/events/catalog'],
  ['SB-RU-LOGIN-EVENT-CODE-STABLE', '/api/v1/events/catalog'],
  ['SB-RU-NAMING-PATTERN-RULE-STABLE', '/api/v1/naming-conventions'],
  ['SB-CP-NAMING-GOVERNANCE-PUBLISHED', '/api/v1/naming-conventions'],
] as const) {
  test(`${key} signs in as the administrator and calls ${url} with that token`, () => {
    const c = find(key);
    const steps = c.steps.filter((s: any) => s.action === 'request');
    const login = steps[0];
    assert.equal(login.url, '{{api}}/api/v1/session/login');
    assert.equal(login.body.username, '{{admin_username}}');
    assert.equal(login.body.password, '{{admin_password}}');
    assert.equal(login.save?.adminToken, 'token');
    const read = steps.find((s: any) => String(s.url).endsWith(url));
    assert.ok(read, 'read step exists');
    assert.equal(read.headers?.authorization, 'Bearer {{adminToken}}');
    assert.equal(read.expected_status, 200);
  });
}
