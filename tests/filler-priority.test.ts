import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILLER_PATTERN, PREEMPT_AFTER_SECONDS, PREEMPT_FILLER_SQL, isFillerSource } from '../apps/api/src/filler-priority.js';

test('only runs started to keep workers busy count as filler', () => {
  for (const s of ['keep-busy', 'keep-busy-sit', ' keep-busy-2 ']) assert.equal(isFillerSource(s), true, s);
  for (const s of ['manual', 'fix-case-loop', 'regression-sweep', 'takeover-fill', '', null, undefined, 'not-keep-busy']) assert.equal(isFillerSource(s as never), false, String(s));
});

test('the preemption statement cancels a running filler SIT execution only, and only for a waiting demanded SIT execution', () => {
  const sql = PREEMPT_FILLER_SQL;
  assert.ok(/SET status = 'cancelled'/.test(sql) && /r\.status IN \('running','preparing'\)/.test(sql), 'cancels running executions');
  assert.ok(sql.includes(`~ '${FILLER_PATTERN}'`) && sql.includes(`!~ '${FILLER_PATTERN}'`), 'the holder is a filler, the waiting one is not');
  assert.ok(/serial_group.? = 'sit'/.test(sql) || sql.includes("'serial_group' = 'sit'"), 'only the SIT slot holder');
  assert.ok(sql.includes("q.status = 'queued'") && sql.includes('q.environment_id = r.environment_id'), 'a queued one on the same environment');
  assert.ok(PREEMPT_AFTER_SECONDS >= 5, 'a short wait is not preempted at once');
  assert.ok(!/DELETE|DROP|TRUNCATE/i.test(sql), 'nothing is deleted');
});
