import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sitMayOverlapSql } from '../apps/api/src/allocation.js';

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const before = { GPW_DEDICATED_LOCAL: process.env.GPW_DEDICATED_LOCAL, GPW_SIT_PARALLEL: process.env.GPW_SIT_PARALLEL };
  for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  try { fn(); } finally { for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v); }
}

test('SIT keeps running one at a time unless both switches are on', () => {
  withEnv({ GPW_DEDICATED_LOCAL: '1', GPW_SIT_PARALLEL: undefined }, () => assert.equal(sitMayOverlapSql('q'), 'false'));
  withEnv({ GPW_DEDICATED_LOCAL: '0', GPW_SIT_PARALLEL: '1' }, () => assert.equal(sitMayOverlapSql('q'), 'false'));
  withEnv({ GPW_DEDICATED_LOCAL: undefined, GPW_SIT_PARALLEL: '1' }, () => assert.equal(sitMayOverlapSql('q'), 'false'));
});

test('with both on, only the local environment that has its worker list may overlap, and the alias is the caller\'s', () => {
  withEnv({ GPW_DEDICATED_LOCAL: '1', GPW_SIT_PARALLEL: '1' }, () => {
    const sql = sitMayOverlapSql('r');
    assert.ok(sql.includes('ov.id = r.environment_id'));
    assert.ok(sql.includes("ov.key = 'sand-bench-local'") && sql.includes("ov.config ? 'worker_lanes'"));
  });
});
