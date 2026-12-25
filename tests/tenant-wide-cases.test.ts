import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TENANT_WIDE_CASE_FILES, holdingSql, tenantWideAdmission, tenantWideCaseSql } from '../apps/api/src/tenant-wide-cases.ts';

const CASES = join(import.meta.dirname, '..', 'sit', 'cases');
const SWITCHES_ON = /withRequire\(\s*["']on["']|setRequire\(\s*["']on["']|require:\s*["']on["']/;

test('every case file that switches "Require authenticator" On is listed as tenant-wide, and only those', () => {
  const switching = readdirSync(CASES).filter((f) => f.endsWith('.sit.ts') && SWITCHES_ON.test(readFileSync(join(CASES, f), 'utf8'))).sort();
  assert.deepEqual([...TENANT_WIDE_CASE_FILES].sort(), switching);
});

test('a tenant-wide case starts only on an empty environment', () => {
  const base = { tenantWide: true, tenantWideRunning: false, otherHolding: false };
  assert.equal(tenantWideAdmission({ ...base, runningOnEnvironment: 0 }), 'start');
  assert.equal(tenantWideAdmission({ ...base, runningOnEnvironment: 1 }), 'wait');
  assert.equal(tenantWideAdmission({ ...base, runningOnEnvironment: 1, tenantWideRunning: true }), 'wait', 'two tenant-wide cases never overlap');
});

test('nothing else starts beside a running tenant-wide case, or while one is holding the environment', () => {
  const base = { tenantWide: false, runningOnEnvironment: 3, tenantWideRunning: false, otherHolding: false };
  assert.equal(tenantWideAdmission(base), 'start');
  assert.equal(tenantWideAdmission({ ...base, tenantWideRunning: true }), 'wait');
  assert.equal(tenantWideAdmission({ ...base, otherHolding: true }), 'wait');
});

test('the SQL names each file as a constant pattern and bounds the hold', () => {
  const sql = tenantWideCaseSql('tc');
  for (const f of TENANT_WIDE_CASE_FILES) assert.ok(sql.includes(`'%${f}%'`), f);
  assert.ok(!/["\\;]/.test(sql));
  const hold = holdingSql('q');
  assert.match(hold, /q\.status = 'queued'/);
  assert.match(hold, /interval '180 seconds'/);
  assert.match(hold, /interval '1800 seconds'/);
});
