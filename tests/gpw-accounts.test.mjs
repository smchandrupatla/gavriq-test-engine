import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../scripts/gpw-accounts.mjs';

const workers = Array.from({length:40},(_,i)=>'worker-'+i.toString(16).padStart(12,'0'));
test('scale out and replace workers without changing a retained login',()=>{
  const old=allocate(workers.slice(0,20));
  const all=allocate([...workers].reverse(),old);
  assert.equal(new Set(Object.values(all)).size,40);
  for (const worker in old) assert.equal(all[worker],old[worker]);
  const replacement='worker-aaaaaaaaaaaa';
  const next=allocate([replacement,...workers.slice(1)],all);
  assert.equal(next[replacement],all[workers[0]]);
  assert.equal(next[workers[39]],all[workers[39]]);
});
test('a duplicated worker, overlapping assignment or unexpected id is rejected',()=>{
  assert.throws(()=>allocate([...workers,workers[1]]));
  assert.throws(()=>allocate(workers,{[workers[1]]:0,[workers[2]]:0}));
  assert.throws(()=>allocate(['other']));
});
