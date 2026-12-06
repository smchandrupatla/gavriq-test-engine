import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_CASES, SANDBENCH_SUITES } from '../apps/api/src/catalog/sandbench-cases.js';

// KAN-2391: the DB viewer and the test hub are suspended on the free Render host by the owner
// (dbviewer 2026-12-06, testhub 2026-12-04), so their health and schema cases answer 503 by design.
// They live in their own suite so the Deployed-surface smoke run reflects the services that are meant to be up.
const SUSPENDED = ['SB-SMOKE-TESTHUB-HEALTH', 'SB-SMOKE-DBVIEWER-HEALTH', 'SB-SMOKE-DBVIEWER-TABLES'];

test('the suspended-service smoke cases are not in the main Deployed-surface smoke suite', () => {
  for (const key of SUSPENDED) {
    const c = (SANDBENCH_CASES as any[]).find(x => x.key === key);
    assert.ok(c, `${key} exists`);
    assert.notEqual(c.suiteKey, 'sb-smoke', `${key} must not be in sb-smoke`);
    assert.equal(c.suiteKey, 'sb-smoke-suspended-services');
  }
});

test('the suspended-services suite exists, so the three cases are still registered and re-runnable', () => {
  const suite = (SANDBENCH_SUITES as any[]).find(s => s.key === 'sb-smoke-suspended-services');
  assert.ok(suite);
  assert.equal(suite.typeKey, 'smoke');
  assert.match(suite.description, /suspended/i);
});
