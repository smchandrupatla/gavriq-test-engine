import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, identityFromRecords, needingRestore, relane } from '../scripts/gpw-accounts.mjs';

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
test('a recreated worker gets the lane its gone predecessor held; the workers that stayed keep theirs',()=>{
  const roster=allocate(workers.slice(0,20));
  const replaced=workers.slice(0,20).filter(w=>roster[w]!==5);
  const fresh='worker-'+'f'.repeat(12);
  const next=relane([...replaced,fresh],roster);
  for (const w of replaced) assert.equal(next[w],roster[w]);
  assert.equal(next[fresh],5);
  assert.equal(Object.keys(next).length,20,'the gone worker leaves the roster');
});
test('relane with no roster gives lanes from 0, and with nothing changed changes nothing',()=>{
  const fresh=relane(workers.slice(0,3),{});
  assert.deepEqual(Object.values(fresh).sort(),[0,1,2]);
  assert.deepEqual(relane(workers.slice(0,3),fresh),fresh);
});

test('only a restarted worker that lost its identity is restored, and each container is looked inside once',()=>{
  const confirmed=new Map([['worker-a','t1']]);
  const looked=[];
  const has=w=>{looked.push(w);return w==='worker-b';};
  const starts=[{worker:'worker-a',startedAt:'t1'},{worker:'worker-b',startedAt:'t1'},{worker:'worker-c',startedAt:'t1'}];
  assert.deepEqual(needingRestore(starts,confirmed,has).map(r=>r.worker),['worker-c']);
  assert.deepEqual(looked,['worker-b','worker-c'],'worker-a was confirmed for this start, so not looked inside');
  assert.equal(confirmed.get('worker-b'),'t1');
  looked.length=0;
  assert.deepEqual(needingRestore([{worker:'worker-a',startedAt:'t2'},{worker:'worker-b',startedAt:'t1'}],confirmed,()=>false).map(r=>r.worker),['worker-a'],'a restart is looked at again');
  assert.equal(looked.length,0);
});
