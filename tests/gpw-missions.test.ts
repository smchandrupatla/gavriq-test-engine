import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import Fastify from 'fastify';
import { gpwFixture } from './helpers/gpw-fixture.js';
import { prepareAssignment } from '../apps/worker/src/gpw-roles.js';

test('Delivery dependencies, evidence, memory, signed release, rollback and policy drift',
  {skip:!process.env.GPW_TEST_DATABASE_URL},async t=>{
  const fixture=gpwFixture(t);
  fixture.cfg.actions.push('coordinate','deploy');
  fixture.save();
  fixture.write('orders.ts','export function verifyPayment() { return validate("private body"); }');
  process.env.DATABASE_URL=process.env.GPW_TEST_DATABASE_URL;
  process.env.PG_SCHEMA='team_test_'+randomUUID().replaceAll('-','');
  process.env.JWT_SECRET=randomUUID();
  process.env.AUTO_SCALE_WORKERS='0';
  const {pool,query,migrate,PG_SCHEMA}=await import('../apps/api/src/db/client.js');
  const {missionRoutes,advanceMission}=await import('../apps/api/src/gpw-missions.js');
  const app=Fastify();
  t.after(async()=>{
    await app.close();
    if (/^team_test_[a-f0-9]{32}$/.test(PG_SCHEMA)) await query('DROP SCHEMA "'+PG_SCHEMA+'" CASCADE');
    await pool.end();
  });
  await migrate();
  await app.register(missionRoutes);
  await app.register((await import('../apps/api/src/routes/build-status.js')).buildStatusRoutes);
  await app.register((await import('../apps/api/src/gpw-assignments.js')).assignmentRoutes);
  await app.register((await import('../apps/api/src/routes/ui.js')).uiRoutes);
  const send=async (path:string,body?:object,expected?:number,token?:string)=>{
    const res=await app.inject({method:body?'POST':'GET',url:'/api/v1/gpw/'+path,payload:body,
      headers:token?{authorization:'Bearer '+token}:{'x-actor-roles':'test_admin'}});
    assert.ok(expected?res.statusCode===expected:res.statusCode<300,path+' '+res.statusCode+' '+res.body.slice(0,500));
    return res.body?res.json().data:null;
  };
  await query("INSERT INTO applications(key,name) VALUES ('gpw','Fixture')");
  await query(`INSERT INTO environments(key,name,config) VALUES ('local','Test','{"applications":["gpw"]}'),('other','Other','{}')`);
  await query(`INSERT INTO test_cases(key,name,application_id,execution_method,automation_status,lifecycle)
    SELECT 'TE-SMOKE-HEALTH','Health',id,'http','automated','active' FROM applications WHERE key='gpw'`);
  await query(`INSERT INTO workers(id,name,capabilities,status,last_heartbeat)
    VALUES ('a','a','["qa.review","sdlc.brief","gpw.context"]','online',now())`);
  const input={application:'gpw',environment:'local',case_keys:['TE-SMOKE-HEALTH'],objective:'Verify payment',monitor_minutes:15};
  await send('missions',{...input,environment:'other'},409);
  await send('missions',{...input,case_keys:['missing']},422);
  const job=await send('missions',input);
  const path='missions/'+job.id;
  const get=()=>send(path);
  const claim=()=>send('assignments/claim',{worker_id:'a'});
  const finish=(job:any)=>send('assignments/'+job.id+'/complete',{worker_id:'a',lease:job.lease,revision:job.revision,brief:prepareAssignment(job)});
  const [first,second]=await Promise.all([claim(),claim()]);
  assert.equal([first,second].filter(Boolean).length,1);
  assert.equal((first||second).role,'implementation-manager');
  await finish(first||second);
  const domain=await claim();
  assert.equal(domain.role,'domain-sme');
  assert.equal(await claim(),null);
  await finish(domain);
  const parallel=await Promise.all([claim(),claim()]);
  assert.deepEqual(parallel.map(x=>x.role).sort(),['full-stack','security-ops']);
  assert.doesNotMatch(JSON.stringify(parallel),/private body/);
  assert.deepEqual(parallel[0].delivery.impact[0].symbols[0].calls,['validate']);
  await Promise.all(parallel.map(finish));
  await finish(await claim());
  await finish(await claim());
  const tick=async()=>{
    await query('UPDATE gpw_missions SET next_check=now() WHERE id=$1',[job.id]);
    await Promise.all([advanceMission(),advanceMission()]);
    return get();
  };
  const checking=await tick();
  assert.equal(checking.status,'checking');
  assert.equal((await query('SELECT * FROM executions')).rowCount,1);
  const {summarize}=await import('../apps/api/src/routes/trigger.js');
  const part=(await query('SELECT * FROM executions')).rows[0]!;
  assert.equal(part.metadata.gpw_expected_cases,1);
  const partial=summarize(checking.run_id,[{...part,status:'passed',metadata:{...part.metadata,gpw_expected_cases:2}}],
    [{execution_id:part.id,status:'passed',evidence_count:1}],1);
  assert.equal(partial.totals.cases,2);
  assert.equal(partial.exit_criteria.met,false);
  assert.notEqual(partial.verdict,'pass');
  async function complete(withEvidence:boolean) {
    const row=(await query("UPDATE executions SET status='passed' WHERE status='queued' RETURNING id")).rows[0]!;
    const result=(await query(`INSERT INTO execution_results(execution_id,test_case_id,status) SELECT $1,id,'passed' FROM test_cases RETURNING id`,[row.id])).rows[0]!;
    await query(`INSERT INTO gpw_reviews(result_id,finished_at,finding,context_revision)
      VALUES ($1,now(),'{"outcome":"passed"}',$2)`,[result.id,checking.base_revision]);
    // Both variants have a reference. Only one has readable, intact evidence.
    if (withEvidence) await query(`INSERT INTO evidence_blobs(storage_key,content,content_type,size_bytes,sha256)
      VALUES ($1,'ok','text/plain',2,encode(sha256('ok'::bytea),'hex'))`,[result.id]);
    await query("INSERT INTO evidence(execution_result_id,evidence_type,storage_key) VALUES ($1,'log',$2)",[result.id,result.id]);
    return tick();
  }
  assert.equal((await complete(false)).status,'attention');
  await send(path+'/control',{action:'retry',application:'other'},409);
  await send(path+'/control',{action:'retry',application:'gpw'});
  await tick();
  assert.equal((await complete(true)).status,'monitoring');
  const raw=await app.inject({url:'/api/v1/ui/live?application_key=gpw&limit=30'});
  assert.equal(raw.statusCode,200,raw.body.slice(0,400));
  assert.equal((await send('portal/gpw/api/v1/ui/live')).workers[0].id,'a');
  assert.deepEqual(await send('portal/gpw/api/v1/fix-proposals'),[]);
  const token=await new SignJWT({roles:['release_manager']}).setProtectedHeader({alg:'HS256'}).setSubject('reviewer')
    .setExpirationTime('2m').sign(new TextEncoder().encode(process.env.JWT_SECRET));
  const commit='a'.repeat(40),rollback_commit='b'.repeat(40);
  const release={operation:'deploy',commit,rollback_commit,revision:job.revision,ticket:'QA-7'};
  await send(path+'/release',release,403);
  await query(`UPDATE environments SET config=config||'{"infra":{"driver":"compose","script":"deploy/fixture/deploy.mjs","state":"up"}}'::jsonb WHERE key='local'`);
  const deployed=await send(path+'/release',release,202,token);
  await send(path+'/release',release,409,token);
  await query("UPDATE deployments SET status='succeeded',commit=$2 WHERE id=$1",[deployed.deployment_id,commit]);
  await (await import('../apps/api/src/infra.js')).setEnvironmentState(checking.environment_id,'up');
  assert.equal((await tick()).status,'checking');
  assert.equal((await complete(false)).status,'attention');
  await send(path+'/release',{...release,operation:'rollback'},409,token);
  await query("UPDATE infra_jobs SET status='cancelled'");
  const rollback=await send(path+'/release',{...release,operation:'rollback',commit:rollback_commit},202,token);
  await query("UPDATE deployments SET status='succeeded',commit=$2 WHERE id=$1",[rollback.deployment_id,rollback_commit]);
  await (await import('../apps/api/src/infra.js')).setEnvironmentState(checking.environment_id,'up');
  assert.equal((await tick()).status,'checking');
  assert.equal((await complete(true)).status,'monitoring');
  await send(path+'/control',{application:'gpw',action:'stop'});
  assert.equal((await get()).status,'stopped');
  const next=await send('missions',input);
  const data=await send('missions/'+next.id);
  assert.equal(data.knowledge.lessons.length,4);
  fixture.write('charter.md','# Changed charter');
  await advanceMission();
  await send('missions/'+next.id,undefined,409);
  assert.equal((await query('SELECT status FROM gpw_missions WHERE id=$1',[next.id])).rows[0]?.status,'blocked');
  assert.equal(await claim(),null);
});
