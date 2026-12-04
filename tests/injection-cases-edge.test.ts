import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_CASES } from '../apps/api/src/catalog/sandbench-cases.js';

// Operator decision 2026-12-04 (KAN-2391): an injection-shaped request counts as handled when the app
// rejects it cleanly (400) or when the platform's edge refuses it first (403). Never a 5xx.
function requestStepStatuses(key: string, index: number): number[] {
  const c = (SANDBENCH_CASES as any[]).find(x => x.key === key);
  assert.ok(c, `case ${key} exists`);
  const s = c.steps.filter((st: any) => st.action === 'request')[index];
  const e = s.expected_status;
  return Array.isArray(e) ? e : [e];
}

test('the channel injection case accepts the edge 403 as well as the app 202', () => {
  const allowed = requestStepStatuses('SB-CH-INJECTION-SHAPED-CHANNEL-VALUE', 1);
  assert.ok(allowed.includes(202) && allowed.includes(403), `allowed: ${allowed}`);
  assert.ok(!allowed.some(n => n >= 500));
});

test('the DB viewer injection case accepts the edge 403 as well as the app 400', () => {
  const allowed = requestStepStatuses('SB-CH-DBVIEWER-INJECTION-SHAPED-TABLE-PARAM', 0);
  assert.ok(allowed.includes(400) && allowed.includes(403), `allowed: ${allowed}`);
  assert.ok(!allowed.some(n => n >= 500));
});
