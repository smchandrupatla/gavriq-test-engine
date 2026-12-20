import test from 'node:test';
import assert from 'node:assert/strict';
import { dedicatedVars } from '../apps/worker/src/identity-lane.js';
import { assessCase, review } from '../apps/worker/src/qa-analysis.js';

const account = (lane:number)=>({worker:'worker-'+lane,lane,operator:'te-worker-user-'+lane,password:'op-'+lane,admin:'gpw-admin-'+lane,adminPassword:'admin-'+lane});
test('40 worker pairs remain distinct across legacy aliases, including lane zero',()=>{
  const workers = Array.from({length:40},(_,n)=>dedicatedVars({username:'analyst',admin_username:'admin',pool_admin_0:'admin',pool_user_1:'analyst',pool_adminpass_0:'demo'},'worker-'+n,n,account(n)));
  for (const field of ['username','admin_username','pool_admin_0','pool_user_1','pool_adminpass_0']) assert.equal(new Set(workers.map(w=>w[field])).size,40);
  assert.ok(workers.every(w=>w.admin_username===w.worker_admin && w.admin_username===w.pool_admin_0 && w.admin_password===w.pool_adminpass_0));
});
test('missing credentials, another worker and a fallback admin are rejected',()=>{
  for (const bad of [account(1),{...account(0),worker:'another'},{...account(0),admin:'admin'},{...account(0),adminPassword:''}])
    assert.throws(()=>dedicatedVars({},'worker-0',0,bad));
});
test('reviewers share reproducible findings and suggest a meaningful checkpoint',()=>{
  const notes=assessCase({missing_objective:true,steps:[{action:'request',status_only:true}]});
  assert.ok(notes.some(n=>n.includes('objective')));
  assert.ok(notes.some(n=>n.includes('HTTP 200')));
  const item={result_id:'r',lease:'x',definition:{},current:{status:'failed',message:'same failure'},history:[{status:'failed',message:'same failure',peer_reviewed:true}]};
  assert.match(review(item).suggestions[0]!,/Another worker/);
  assert.ok(!review({...item,history:[{...item.history[0]!,peer_reviewed:false}]}).suggestions.some(n=>n.includes('Another worker')));
});
