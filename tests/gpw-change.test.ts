import test from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join,dirname } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { prepareChange } from '../apps/worker/src/gpw-change.js';
import { gpwFixture } from './helpers/gpw-fixture.js';

test('Application source changes require an approved module and operator permissions',async t=>{
  const f=gpwFixture(t);
  const input={application:'gpw',story:'QA-1',task:'QA-2',objective:'Verify payment',path:'orders.ts',
    symbol:'verifyPayment',examples:[{args:[],expected:true}],change:{before:'"private body"',after:'true'}};
  await assert.rejects(prepareChange(input),/not authorized/);
  f.cfg.actions.push('draft'); f.save();
  await assert.rejects(prepareChange({...input,path:'other.ts'}),/authorized code/);
  await assert.rejects(prepareChange({...input,change:undefined}),/source export/);
  await assert.rejects(prepareChange(input,'untrusted'),/does not allow/);
  await assert.rejects(prepareChange({...input,change:{before:'missing',after:'true'}}),/exactly once/);
});

test('Source work cannot borrow another delivery or ignore a stale checkout',async t=>{
  const f=gpwFixture(t);
  f.cfg.actions.push('draft'); f.save();
  const old=process.env.TEST_ENGINE_API;
  const server=createServer((_,res)=>{
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({data:{application:'another',status:'verified',revision:'old'}}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{
    server.close();
    if (old===undefined) delete process.env.TEST_ENGINE_API; else process.env.TEST_ENGINE_API=old;
  });
  const address=server.address();
  assert.ok(address&&typeof address!=='string');
  process.env.TEST_ENGINE_API='http://127.0.0.1:'+address.port;
  await assert.rejects(prepareChange({application:'gpw',story:'QA-1',task:'QA-2',objective:'Verify payment',
    path:'orders.ts',symbol:'verifyPayment',examples:[{args:[],expected:true}],delivery_id:randomUUID(),
    change:{before:'"private body"',after:'true'}}),/completed delivery review/);
});

test('A generated regression fails before, passes after, and only an approved patch applies',
 {skip:process.env.GPW_DOCKER_CHECK!=='1'},async t=>{
  const f=gpwFixture(t);
  const root=dirname(process.env.GPW_PROFILE_FILE!);
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root});
  f.cfg.actions.push('draft','apply_source'); f.save();
  f.write('orders.ts','export function verifyPayment(amount:number){return amount >= 0;}\n');
  git('init','-q'); git('add','.');
  git('-c','user.email=test@example.invalid','-c','user.name=Fixture','commit','-qm','fixture');
  const input={application:'gpw',story:'QA-1',task:'QA-2',objective:'Reject zero payment',path:'orders.ts',
    symbol:'verifyPayment',examples:[{args:[0],expected:false},{args:[1],expected:true}],change:{before:'>= 0',after:'> 0'}};
  const draft=await prepareChange(input);
  assert.match(draft.patch,/tests\/gpw-qa-2.test.mjs/);
  assert.equal(git('status','--porcelain').length,0);
  await assert.rejects(prepareChange(draft.request,'wrong'),/Approval does not match/);
  assert.ok((await prepareChange(draft.request,draft.hash)).applied);
  assert.match(readFileSync(join(root,'orders.ts'),'utf8'),/amount > 0/);
  await assert.rejects(prepareChange(draft.request,draft.hash),/changed/);
});
