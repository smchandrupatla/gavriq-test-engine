import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_ALL_CASES, SANDBENCH_ALL_SUITES } from '../apps/api/src/catalog/sandbench-catalog.js';

// KAN-2554 (umbrella KAN-2391): four Sand Bench cases are red for environment reasons, not application defects.
//  1. SB-INT-EXTERNAL-SYSTEM-DUMMY-PING and SBE-EV-TEC-DELIVERY-SUCCEEDED need the Test Hub / API portal, which the
//     owner suspended on the free Render host (ok:false, delivery status "failed"). They move to the
//     sb-smoke-suspended-services suite with a Test Hub precondition, exactly as KAN-2391 / KAN-2552 did.
//  2. SBE-RT-MQ-END-TO-END and SBE-RT-KAFKA-END-TO-END need a real broker the free environment does not have
//     (operator decision 2026-12-05). They carry the existing `needs-broker` tag (KAN-2391 convention).
// No assertion, expected status or step changes.
// KAN-2770: SBE-RT-FTP-END-TO-END was upgraded from a simulated run to a real file transfer, as its own note asked
// for once a file-transfer server existed. The free host has none, so it carries `needs-broker` too.

function find(key: string): any {
  const c = (SANDBENCH_ALL_CASES as any[]).find((x) => x.key === key);
  assert.ok(c, `case ${key} exists`);
  return c;
}

for (const key of ['SB-INT-EXTERNAL-SYSTEM-DUMMY-PING', 'SBE-EV-TEC-DELIVERY-SUCCEEDED']) {
  test(`${key}: sits in the suspended-services suite and says it needs the Test Hub running`, () => {
    const c = find(key);
    assert.equal(c.suiteKey, 'sb-smoke-suspended-services');
    assert.match(c.preconditions, /Test Hub running/);
    assert.match(c.preconditions, /suspended/);
    assert.ok((SANDBENCH_ALL_SUITES as any[]).some((s) => s.key === c.suiteKey), 'the suite is defined');
  });
}

for (const key of ['SBE-RT-MQ-END-TO-END', 'SBE-RT-KAFKA-END-TO-END', 'SBE-RT-FTP-END-TO-END']) {
  test(`${key}: is tagged needs-broker and keeps its suite`, () => {
    const c = find(key);
    assert.ok((c.tags || []).includes('needs-broker'), `tags: ${c.tags}`);
    assert.equal(c.suiteKey, 'sb-portal-roundtrip');
  });
}

test('the API round trip is not tagged needs-broker (it needs no broker)', () => {
  assert.ok(!(find('SBE-RT-API-END-TO-END').tags || []).includes('needs-broker'));
});

test('the moved cases keep their assertions (only the suite moved)', () => {
  const ping = find('SB-INT-EXTERNAL-SYSTEM-DUMMY-PING').steps.find((s: any) => /\/dummy$/.test(String(s.url)));
  assert.equal(ping.expected_status, 200);
  assert.deepEqual(ping.expect_json, [{ path: 'ok', equals: true }, { path: 'system', equals: 'ext_sanctions' }]);
  const run = find('SBE-EV-TEC-DELIVERY-SUCCEEDED').steps.find((s: any) => String(s.url).endsWith('/api/v1/runs'));
  assert.equal(run.expected_status, 202);
  assert.deepEqual(run.expect_json.find((e: any) => e.path === 'delivery.sent'), { path: 'delivery.sent', equals: 1 });
  assert.deepEqual(run.expect_json.find((e: any) => e.path === 'delivery.results.0.status'), { path: 'delivery.results.0.status', equals: 'acknowledged' });
});
