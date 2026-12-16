import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyDispatch } from '../apps/worker/src/gpw-dispatch.js';

test('GPW dispatch recovers transient timeouts and requires a current policy',async()=>{
  const abort=new AbortController();
  const pause=async()=>{};
  let n=0;
  const state={status:'running',revision:'v1'};
  const read=async()=>{if (++n<3) throw Error('timeout');return state};
  assert.equal(await verifyDispatch(read,'v1',abort.signal,true,pause),'ready');
  assert.equal(n,3);
  assert.deepEqual(await verifyDispatch(read,'v2',abort.signal,true,pause),{blocked:'GPW application context changed.'});
  assert.equal(n,4);
  const offline=async()=>{throw Error('timeout')};
  assert.deepEqual(await verifyDispatch(offline,'v1',abort.signal,true,pause),{blocked:'Unable to verify GPW application guidance.'});
  assert.equal(await verifyDispatch(offline,'v1',abort.signal,true,async()=>abort.abort()),'cancelled');
});
