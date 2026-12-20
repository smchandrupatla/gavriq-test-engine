import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, streak, limits } from '../scripts/gpw-stability.mjs';

const row = (key, kind = 'http', extra = {}) => ({ key, kind, streak: 0, ...extra });
const ten = Array(10).fill('passed');
test('only ten consecutive executions qualify and a non-pass resets the count', () => {
  assert.equal(streak(ten), 10);
  assert.equal(streak(ten.slice(1)), 9);
  for (const status of ['failed', 'error', 'skipped', 'missing', 'cancelled']) {
    assert.equal(streak(['passed', status, ...ten]), 1);
  }
  assert.equal(streak([]), 0);
});
test('reserve each case once, allowing another case to use a waiting slot', () => {
  const rows = [row('stable','http',{streak:10}),row('busy','browser',{active:true}),
    row('slow','browser'), row('hold','http',{hold:true}), row('fast'),row('fast'),row('second')];
  assert.deepEqual(choose(rows, { total: 3, browser: 1 }).map(r=>r.key), ['fast','second']);
});
test('one SIT and one performance job at a time, with public reads filling the rest', () => {
  const rows=['sit','sit','performance','performance','public','public'].map((kind,i)=>row(String(i),kind));
  assert.deepEqual(choose(rows, limits(4, 4, 8000)).map(r=>r.key), ['0','2','4','5']);
});
test('resource pressure throttles new work and respects the online pool', () => {
  assert.equal(limits(40, 0, 10000).total, 0);
  assert.equal(limits(40, 40, 500).total, 0);
  assert.ok(limits(40, 40, 2500).browser < limits(40, 40, 12000).browser);
  assert.ok(limits(40, 40, 12000).total >= 40);
  assert.equal(limits(40,40,12000,7).total,0);
  assert.equal(limits(40,40,12000,3).performance,0);
  assert.equal(limits(40,40,12000,3).browser,2);
});
