import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';

// Operator decision 2026-12-04 (KAN-2391): cases that need a real broker the free environment does not have
// are tagged `needs-broker` so they can be filtered and excluded from continuous runs until a broker exists.
const MQ_SEND = ['SB-MQ-PORTAL-SEND-ACCEPTED', 'SB-MQ-PORTAL-SBE-TESTHUB-REACHABLE', 'SB-MQ-PORTAL-MULTI-SEND-INDEPENDENT'];

for (const key of MQ_SEND) {
  test(`${key} is tagged needs-broker`, () => {
    const c = (SANDBENCH_ALL_CASES as any[]).find(x => x.key === key);
    assert.ok(c, `case ${key} exists`);
    assert.ok((c.tags || []).includes('needs-broker'), `tags: ${c.tags}`);
  });
}
