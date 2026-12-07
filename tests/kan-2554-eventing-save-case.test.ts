import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';

// KAN-2554 (umbrella KAN-2391): the real Sand Bench route PATCH /api/v1/settings/eventing (liveConsole.ts saveEventing)
// answers the FLAT settings object { enabled, channel, queue, topic, headers, persisted }. The {saved, key, value}
// wrapper belongs to the generic PATCH /api/v1/settings/:key, so the case must not assert it on the eventing route.

function eventingCase(): any {
  const c = (SANDBENCH_ALL_CASES as any[]).find((x) => x.key === 'SBE-EV-BIZ-EVENTING-CONFIGURED');
  assert.ok(c, 'case SBE-EV-BIZ-EVENTING-CONFIGURED exists');
  return c;
}

function saveStep(): any {
  const s = (eventingCase().steps as any[]).find((x) => x.method === 'PATCH' && /\/api\/v1\/settings\/eventing$/.test(x.url));
  assert.ok(s, 'the PATCH /api/v1/settings/eventing step exists');
  return s;
}

test('eventing save step asserts the flat response fields at the same strength', () => {
  const s = saveStep();
  assert.equal(s.expected_status, 200);
  const byPath = new Map<string, any>((s.expect_json as any[]).map((e) => [e.path, e]));
  assert.equal(byPath.get('channel')?.equals, '{{ev_channel}}');
  assert.equal(byPath.get('queue')?.equals, '{{ev_queue}}');
  assert.equal(byPath.get('persisted')?.exists, true);
});

test('eventing save step no longer asserts the generic-route wrapper (saved / key / value.*)', () => {
  const paths = (saveStep().expect_json as any[]).map((e) => String(e.path));
  for (const p of paths) {
    assert.ok(p !== 'saved' && p !== 'key' && !p.startsWith('value.'), `wrapper path still asserted: ${p}`);
  }
});

test('eventing case keeps its event-recorded step and known-defect tag', () => {
  const c = eventingCase();
  const steps = c.steps as any[];
  const lastEvent = steps.reduce((n: number, x: any, i: number) => (JSON.stringify(x).includes('biz.eventing.configured') ? i : n), -1);
  assert.ok(steps.indexOf(saveStep()) < lastEvent,
    'an event-recorded step for biz.eventing.configured follows the save');
  assert.ok(/not-emitted|known.defect/i.test(JSON.stringify([c.tags, c.defect, c.objective])), 'known-defect marker kept');
  assert.ok(!/saved:true and key eventing/.test(c.description), 'description no longer names the old shape');
});
