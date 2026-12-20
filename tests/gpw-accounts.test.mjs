import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, identityFromRecords } from '../scripts/gpw-accounts.mjs';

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
test('a restarted worker gets its saved identity back, and only when both saved accounts are finished',()=>{
  const op={password:'o-secret'}, ad={password:'a-secret'};
  assert.deepEqual(identityFromRecords(workers[3],7,op,ad),{worker:workers[3],lane:7,operator:'te-worker-user-7',admin:'gpw-admin-7',password:'o-secret',adminPassword:'a-secret'});
  assert.equal(identityFromRecords(workers[3],7,null,ad),null);
  assert.equal(identityFromRecords(workers[3],7,op,{password:'x',initial:'first'}),null);
  assert.equal(identityFromRecords(workers[3],7,op,{}),null);
});
