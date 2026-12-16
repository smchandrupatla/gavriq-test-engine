/** Use a disposable PostgreSQL database. A unique schema isolates concurrent runs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { reviewBatch } from '../apps/worker/src/qa-analysis.js';
import { prepareAssignment } from '../apps/worker/src/gpw-roles.js';
import { gpwFixture } from './helpers/gpw-fixture.js';

test('GPW delegation, evidence comparison, recovery and publication', {skip:!process.env.GPW_TEST_DATABASE_URL}, async t=>{
  const fixture=gpwFixture(t);
  process.env.DATABASE_URL=process.env.GPW_TEST_DATABASE_URL;
  process.env.PG_SCHEMA='gpw_test_'+randomUUID().replaceAll('-','');
  const {pool,query,migrate,PG_SCHEMA}=await import('../apps/api/src/db/client.js');
  const {gpwRoutes}=await import('../apps/api/src/routes/gpw.js');
  const {executionRoutes}=await import('../apps/api/src/routes/executions.js');
  const {uiRoutes}=await import('../apps/api/src/routes/ui.js');
  const {fixProposalRoutes}=await import('../apps/api/src/routes/fix-proposals.js');
  const {publishNext}=await import('../apps/api/src/gpw-confluence.js');
  const app=Fastify();
  t.after(async ()=>{
    await app.close();
    if (/^gpw_test_[a-f0-9]{32}$/.test(PG_SCHEMA)) await query('DROP SCHEMA "'+PG_SCHEMA+'" CASCADE');
    await pool.end();
  });
  await migrate();
  delete process.env.GPW_CONFLUENCE_TARGETS;
  process.env.GPW_DIAGNOSIS='off';
  await app.register(gpwRoutes);
  await app.register((await import('../apps/api/src/gpw-assignments.js')).assignmentRoutes);
  await app.register(executionRoutes);
  await app.register(uiRoutes);
  await app.register(fixProposalRoutes);
  Object.assign(process.env,{GPW_CONFLUENCE_TARGETS:'{"gpw":{"spaceId":"1","parentId":"2"}}',
    GPW_CONFLUENCE_URL:'https://example.invalid/wiki',GPW_CONFLUENCE_EMAIL:'test@example.org',
    GPW_PUBLIC_URL:'https://engine.invalid',GPW_CONFLUENCE_TOKEN:'fixture'});
  const send=async (path:string,body?:object,expected?:number)=>{
    const res=await app.inject({method:body?'POST':'GET',url:'/api/v1/'+path,payload:body});
    assert.ok(expected ? res.statusCode===expected : res.statusCode<300,path+' '+res.statusCode+' '+res.body.slice(0,450));
    return res.body ? res.json().data : null;
  };
  const id=randomUUID(),env=randomUUID();
  await query("INSERT INTO applications(key,name) VALUES ('gpw','Fixture')");
  await query("INSERT INTO environments(id,key,name) VALUES ($1,'test','Test'),(gen_random_uuid(),'other','Other')",[env]);
  await query(`INSERT INTO test_cases(id,key,name,application_id,execution_method,automation_status,lifecycle)
    SELECT $1,'TE-SMOKE-HEALTH','Test',id,'http','automated','active' FROM applications WHERE key='gpw'`,[id]);
  await query(`INSERT INTO workers(id,name,capabilities,status,last_heartbeat)
    VALUES ('a','a','["qa.review","gpw.context"]','online',now()), ('b','b','["qa.review","gpw.context"]','online',now()),
    ('c','c','[]','online',now()),('d','d','["qa.review"]','draining',now())`);
  const args={application:'gpw',environment:'test',scope:{case_keys:['TE-SMOKE-HEALTH']},requested_workers:1};
  await send('gpw/tasks',{...args,kind:'qa.run',scope:{case_ids:[]}},400);
  fixture.write('rules.md','Changed');
  await send('gpw/tasks',{...args,kind:'qa.plan'},403);
  await send('gpw/tasks',{...args,kind:'qa.run'},403);
  assert.equal((await send('gpw/context/gpw')).ready,false);
  fixture.write('rules.md','# Rules\nUse synthetic data.');
  await query(`UPDATE workers SET capabilities='["qa.review","sdlc.brief","gpw.context"]' WHERE id='a'`);
  const plan=await send('gpw/tasks',{...args,kind:'qa.plan'});
  assert.equal(plan.total_cases,1);
  const assignment=await send('gpw/assignments',{application:'gpw',role:'domain-sme',objective:'Payment review'},202);
  assert.equal(assignment.revision,plan.context_revision);
  assert.equal(await send('gpw/assignments/claim',{worker_id:'b'}),null);
  const work=await send('gpw/assignments/claim',{worker_id:'a'});
  assert.equal(work.id,assignment.id);
  assert.doesNotMatch(JSON.stringify(work),/private body/);
  const brief=prepareAssignment(work);
  assert.equal(brief.code[0]?.symbols[0]?.name,'verifyPayment');
  assert.equal(brief.documents.find(d=>d.kind==='business')?.heading,'Payment review');
  const sent={worker_id:'a',revision:work.revision,lease:work.lease,brief};
  const endpoint='gpw/assignments/'+assignment.id;
  await send(endpoint+'/complete',{...sent,worker_id:'b'},409);
  await send(endpoint+'/complete',sent);
  await send(endpoint+'/complete',sent,409);
  assert.equal((await send(endpoint)).status,'ready');
  await query(`INSERT INTO evidence_blobs(storage_key,content,content_type,size_bytes,sha256)
    VALUES ('example',$1,'application/json',100,'same')`,[Buffer.from('{"exchanges":[{"outcome":"failed","response":{"status":500}}]}')]);
  async function record(key:string,environment='test'){
    const x=(await query(`INSERT INTO executions(key,environment_id,test_case_ids,status,metadata)
      SELECT $1,id,ARRAY[$2::uuid],'running','{"application_key":"gpw"}' FROM environments WHERE key=$3 RETURNING id`,[key,id,environment])).rows[0]!;
    const request={url:'/api/v1/executions/'+x.id+'/results',method:'POST' as const,
      headers:{'x-result-delivery':randomUUID()},payload:{test_case_id:id,status:'failed',message:'HTTP 500 at /orders/123',
      evidence:[{type:'http_transcript',storage_key:'example'}]}};
    const created=await app.inject(request);
    assert.equal(created.statusCode,201,created.body);
    const duplicate=await app.inject(request);
    assert.equal(duplicate.json().data.id,created.json().data.id);
    return created.json().data;
  }
  await record('other','other');
  await record('first');
  const current=await record('second');
  const claim=(worker_id:string)=>send('gpw/claim',{worker_id});
  assert.equal(await claim('c'),null);
  assert.equal(await claim('d'),null);
  const [a,b]=await Promise.all([claim('a'),claim('b')]);
  const jobs=[...a||[],...b||[]];
  assert.equal(jobs.length,3);
  const selected=jobs.find(j=>j.result_id===current.id);
  assert.equal(selected.history.length,1);
  assert.equal(selected.context.readings.length,7);
  assert.equal(selected.context.readings.find((r:any)=>r.kind==='business').path,'business.md');
  assert.equal(selected.current.failed_step,1);
  await query("UPDATE gpw_reviews SET available_at=now()-interval '1 minute'");
  const reclaimed=await claim('b');
  assert.equal((await send('gpw/complete',{worker_id:'a',reviews:reviewBatch(jobs)})).accepted,0);
  const done={worker_id:'b',reviews:reviewBatch(reclaimed)};
  assert.equal((await send('gpw/complete',done)).accepted,3);
  assert.equal((await send('gpw/complete',done)).accepted,0);
  const report=await send('gpw/runs/second');
  assert.equal(report.repeats,1);
  assert.equal(report.items[0].finding.confidence,'high');
  assert.equal(report.items[0].finding.matches[0].identical_evidence,true);
  assert.equal((await send('ui/executions/second')).results[0].reviewer,'b');
  const recorded=(await send('ui/executions/second')).results[0];
  assert.equal(recorded.remarks.filter((s:string)=>s.startsWith('GPW failure analysis')).length,1);
  await send('gpw/results/'+current.id+'/diagnose',{},409);
  assert.equal((await send('gpw/runs/second/review',{})).queued,0);
  assert.equal((await query('SELECT * FROM gpw_publications')).rowCount,2);
  await publishNext(async ()=>new Response('',{status:503}));
  assert.equal((await query("SELECT * FROM gpw_publications WHERE last_error='Confluence HTTP 503'")).rowCount,1);
  await publishNext(async (_url,init)=>Response.json(init?.method==='POST'?{id:'123'}:{results:[]}));
  assert.equal((await query("SELECT * FROM gpw_publications WHERE state='published'")).rowCount,1);
  const queued=await send('gpw/tasks',{...args,kind:'qa.run'});
  assert.equal(queued.report_url,'/api/v1/gpw/runs/'+queued.run_id);
  assert.equal((await send('gpw/runs/'+queued.run_id)).assessment,'incomplete');
  const proposal=await send('gpw/results/'+current.id+'/propose',{},202);
  await send('gpw/results/'+current.id+'/propose',{},409);
  const patch=await send('fix-proposals/claim',{agent_id:'test'});
  assert.match(patch.guidance.application_rules,/Use synthetic data/);
  assert.equal(patch.id,proposal.id);
  assert.equal(patch.failure.message,'HTTP 500 at /orders/123');
  assert.equal(patch.evidence.length,1);
  const decision=await send('fix-proposals/'+proposal.id+'/complete',{
    status:'applied',before_source:'fixture before',after_source:'fixture after',diff:'test only',
  });
  assert.equal(decision.approval_required,true);
  assert.equal(await send('fix-proposals/claim',{agent_id:'test'}),null);
  await send('fix-proposals/'+proposal.id+'/apply',{},403);
  await send('fix-proposals/'+proposal.id+'/reject',{reason:'Fixture complete'});
  await query("UPDATE gpw_publications SET state='failed' WHERE latest_result=$1",[current.id]);
  assert.equal((await send('gpw/results/'+current.id+'/publish',{},202)).queued,1);
  assert.equal((await send('gpw/results/'+current.id+'/publish',{},202)).queued,0);
  await query("UPDATE workers SET last_heartbeat=now()");
  assert.equal(await send('executions/claim',{worker_id:'a'}),null);
  const execution=await send('executions/claim',{worker_id:'a',capabilities:['gpw.context']});
  assert.equal(execution.gpw_context.readings.length,7);
  assert.equal(execution.gpw_context.revision,plan.context_revision);
  assert.equal((await send('executions/'+execution.id+'/status')).status,'running');
  const fourth=await record('fourth');
  const batch=await claim('a');
  fixture.write('orders.ts','export function checkPayment() {}');
  assert.equal((await send(endpoint)).status,'blocked');
  assert.equal((await send('executions/'+execution.id+'/status')).status,'blocked');
  assert.equal((await send('gpw/complete',{worker_id:'a',reviews:reviewBatch(batch)})).accepted,0);
  const fresh=await claim('a');
  assert.equal(fresh[0].result_id,fourth.id);
  assert.notEqual(fresh[0].context.revision,plan.context_revision);
  assert.equal((await send('gpw/runs/second')).items[0].review_status,'stale');
  await send('gpw/results/'+current.id+'/publish',{},403);
  await send('gpw/results/'+current.id+'/propose',{},403);
  let called=false;
  await publishNext(async()=>{called=true;return new Response('');});
  assert.equal(called,false);
  assert.equal((await send('gpw/runs/second/review',{})).queued,1);
  fixture.write('rules.md','');
  assert.equal(await claim('a'),null);
  assert.equal((await send('ui/executions/second')).results[0].review_status,'blocked');
});
