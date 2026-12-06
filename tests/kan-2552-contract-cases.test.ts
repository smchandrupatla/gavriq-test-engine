import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_ALL_CASES, SANDBENCH_ALL_SUITES } from '../apps/api/src/catalog/sandbench-catalog.js';

// KAN-2552: three causes of red Sand Bench use-case cases, all in the catalogue (not the application).
//  1. The runner stringifies a substituted value in a `body` object, so `{ enabled: '{{fw_enabled}}' }` reaches
//     PATCH /events/framework as the text "true", which the application refuses. `body_json` keeps the boolean.
//  2. Logging forward and retainDays are environment-only (Sand Bench KAN-2039/KAN-2046): PUT /settings/logging
//     answers 422 to a request carrying either, so a case asserting a successful save is stale.
//  3. The two cases that need the suspended Test Hub move to the suspended-services suite, as KAN-2391 did.

function find(key: string): any {
  const c = (SANDBENCH_ALL_CASES as any[]).find((x) => x.key === key);
  assert.ok(c, `case ${key} exists`);
  return c;
}
const steps = (key: string): any[] => find(key).steps;
const pathOf = (s: any) => String(s.url || '').replace('{{api}}', '').split('?')[0] ?? '';
const isRequest = (s: any, method: string, path: string) =>
  s.action === 'request' && String(s.method).toUpperCase() === method && pathOf(s) === path;
const isLoggingPut = (s: any) => isRequest(s, 'PUT', '/api/v1/settings/logging');
function safeParse(text: string): unknown {
  // A placeholder inside a JSON string stays text; an unquoted one stands for a boolean or number.
  const resolved = text.replace(/\{\{\s*[\w.-]+\s*\}\}/g, (m, offset: number) => (text[offset - 1] === '"' || /[\w"]/.test(text[offset - 1] ?? '') ? 'x' : '0'));
  try { return JSON.parse(resolved); } catch { return undefined; }
}
const carriesLoggingField = (s: any) => {
  const b = s.body ?? (s.body_json !== undefined ? safeParse(s.body_json) : undefined);
  return !!b && typeof b === 'object' && ('forward' in b || 'retainDays' in b);
};

// (a) the framework saves keep the boolean a boolean
for (const key of ['SB-UC-eventFramework-MAIN', 'SB-UC-eventFramework-EXC-2']) {
  test(`${key}: the framework save sends the enabled flag as a JSON boolean (body_json, unquoted placeholder)`, () => {
    const patch = steps(key).filter((s) => isRequest(s, 'PATCH', '/api/v1/events/framework'));
    assert.equal(patch.length, 1);
    assert.equal(patch[0].body, undefined, 'a body object would turn the substituted boolean into the text "true"');
    assert.equal(patch[0].body_json, '{"enabled":{{fw_enabled}}}');
    assert.equal(patch[0].expected_status, 200);
  });
}

test('no catalogue step sends a captured boolean or number as a quoted placeholder inside a body object', () => {
  const NUMERIC_OR_BOOL = /^(enabled|retainDays|count|limit|days|port|ttl)$/;
  const offenders: string[] = [];
  for (const c of SANDBENCH_ALL_CASES as any[]) {
    for (const s of c.steps || []) {
      if (!s || typeof s.body !== 'object' || s.body === null) continue;
      for (const [k, v] of Object.entries(s.body)) {
        if (NUMERIC_OR_BOOL.test(k) && typeof v === 'string' && /^\{\{[\w.-]+\}\}$/.test(v.trim())) offenders.push(`${c.key}: ${k}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

// (b) logging settings are environment-only: the cases assert the refusal
const LOGGING_CASES = ['SB-UC-configurationAppConfigs-MAIN', 'SB-UC-configurationAppConfigs-ALT-2', 'SB-UC-configurationAppConfigs-EXC-1'];
for (const key of LOGGING_CASES) {
  test(`${key}: the logging save is asserted as a deliberate 422 refusal, followed by a read proving nothing changed`, () => {
    const all = steps(key);
    const puts = all.filter(isLoggingPut);
    assert.equal(puts.length, 1, 'one refused save, no restore step');
    const put = puts[0];
    assert.equal(put.expected_status, 422);
    assert.ok(carriesLoggingField(put), 'the save still carries forward and retainDays');
    assert.ok((put.expect_json || []).some((e: any) => e.path === 'error.message' && /cannot be changed here/.test(String(e.contains ?? e.equals ?? ''))), 'asserts the refusal message');
    assert.ok((put.expect_json || []).some((e: any) => e.path === 'error.details.forward' && /cannot be changed here/.test(String(e.contains ?? e.equals ?? ''))), 'asserts the forward field text');
    const readAfter = all.slice(all.indexOf(put) + 1).find((s) => isRequest(s, 'GET', '/api/v1/settings/logging'));
    assert.ok(readAfter, 'a GET of the logging settings follows the refusal');
    assert.equal(readAfter.expected_status, 200);
    assert.ok((readAfter.expect_json || []).some((e: any) => e.path === 'data.forward' && e.equals === '{{fwd}}'), 'forward is unchanged');
    assert.ok((readAfter.expect_json || []).some((e: any) => e.path === 'data.retainDays' && e.equals === '{{retain}}'), 'retainDays is unchanged');
  });
  test(`${key}: the text no longer claims a successful or sanitised logging save`, () => {
    const c = find(key);
    const text = [c.name, c.objective, c.description, c.expected, c.dataProfile?.data, ...c.steps.map((s: any) => s.description)].join(' ');
    assert.doesNotMatch(text, /sanitized to "off"|sanitised|restored to the real original|restore the real original|idempotent echo|server-confirmed|confirms with updatedAt|fresh updatedAt|save logging \(echo\)/i);
    assert.match(text, /refus|422|environment|deployment/i);
  });
}

test('no catalogue case expects a 200 from PUT /settings/logging carrying forward or retainDays', () => {
  const bad: string[] = [];
  for (const c of SANDBENCH_ALL_CASES as any[]) {
    for (const s of c.steps || []) {
      if (isLoggingPut(s) && carriesLoggingField(s) && (s.expected_status === undefined || s.expected_status === 200)) bad.push(c.key);
    }
  }
  assert.deepEqual(bad, []);
});

// (c) the two Test Hub cases live with the other suspended-service cases
for (const key of ['SB-UC-externalSystems-MAIN', 'SB-UC-configurationEventing-MAIN']) {
  test(`${key}: sits in the suspended-services suite and says it needs the Test Hub running`, () => {
    const c = find(key);
    assert.equal(c.suiteKey, 'sb-smoke-suspended-services');
    assert.match(c.preconditions, /Test Hub running/);
    assert.ok(c.steps.length >= 3);
    assert.ok((SANDBENCH_ALL_SUITES as any[]).some((s) => s.key === c.suiteKey), 'the suite is defined');
  });
}

test('the Test Hub cases keep their assertions (only the suite moved)', () => {
  const dummy = steps('SB-UC-externalSystems-MAIN').find((s) => /\/dummy$/.test(pathOf(s)));
  assert.equal(dummy.expected_status, 200);
  assert.deepEqual(dummy.expect_json, [{ path: 'ok', equals: true }, { path: 'system', equals: '{{sys_id}}' }]);
  const hubTest = steps('SB-UC-configurationEventing-MAIN').find((s) => /\/settings\/eventing\/test$/.test(pathOf(s)));
  assert.equal(hubTest.expected_status, 200);
  assert.deepEqual(hubTest.expect_json, [{ path: 'ok', equals: true }, { path: 'target', equals: 'testhub' }]);
});
