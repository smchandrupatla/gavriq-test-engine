import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, withTransaction } from './db/client.js';
import { authorize } from './gpw-context.js';
import { audit, verifyBearer } from './middleware/rbac.js';
import { learn } from './gpw-intelligence.js';
import { createDeployment } from './infra.js';
import { queueRun, loadRun, summarize } from './routes/trigger.js';
import type { Role } from '../../worker/src/gpw-roles.js';

const dependencies:Record<Role,Role[]>={
  'implementation-manager':[], 'domain-sme':['implementation-manager'],
  'full-stack':['domain-sme'], 'security-ops':['domain-sme'],
  'quality-engineering':['full-stack','security-ops'],devops:['quality-engineering'],
};
const key=z.string().trim().min(1).max(180);
const request=z.strictObject({application:key,environment:key,objective:z.string().trim().min(3).max(1000),
  case_keys:z.array(key).min(1).max(100).refine(v=>new Set(v).size===v.length),
  requested_workers:z.number().int().min(1).max(60).default(1),monitor_minutes:z.number().int().min(15).max(10080).optional()});
const sha=z.string().regex(/^[a-f0-9]{40}$/);
const release=z.strictObject({operation:z.enum(['deploy','rollback']),revision:z.string().length(64),commit:sha,
  rollback_commit:sha.optional(),ticket:z.string().regex(/^[A-Z][A-Z0-9]+-[1-9]\d*$/)});
const select=`SELECT m.*,a.key AS application,e.key AS environment,e.status AS env_status,
  e.config->'applications' AS apps FROM gpw_missions m JOIN applications a ON a.id=m.application_id
  JOIN environments e ON e.id=m.environment_id`;
const stepList=`SELECT id,role,worker_id,dependencies,attempts,brief,blocked_reason,finished_at,
  CASE WHEN blocked_reason IS NOT NULL THEN 'blocked' WHEN finished_at IS NOT NULL THEN 'ready'
    WHEN available_at>now() THEN 'working' WHEN attempts>=5 THEN 'failed' ELSE 'waiting' END AS state
  FROM gpw_assignments WHERE mission_id=$1 ORDER BY created_at,role`;
function scope(m:any) {
  return {application:m.application,environment:m.environment,scope:{case_keys:m.case_keys},
    requested_workers:m.requested_workers,trigger_source:'app-assist',reason:'GPW delivery verification'};
}
async function current(m:any) {
  if (m.env_status!=='active'||!Array.isArray(m.apps)||!m.apps.includes(m.application)) return 'Environment is no longer assigned to this application.';
  const ctx=await authorize(m.application,'coordinate',m.revision,m.objective);
  if (!ctx.ok) return ctx.error;
  const base=await authorize(m.application,'review',m.base_revision);
  if (!base.ok) return base.error;
  if (m.monitor_minutes&&!ctx.context.actions.includes('schedule')) return 'Scheduled checks disabled.';
  return null;
}
const event=(status:string,detail:object={})=>JSON.stringify([{at:new Date().toISOString(),status,...detail}]);

/** A short transaction per transition. Queue writes use this same transaction,
 * so a restart can never leave a half-issued run or duplicate its shards. */
export async function advanceMission() {
  return withTransaction(async db=>{
    const m=(await db.query(select+` WHERE m.next_check<=now() ORDER BY m.next_check LIMIT 1 FOR UPDATE OF m SKIP LOCKED`)).rows[0];
    if (!m) return false;
    const move=async (status:string,reason:string|null=null,delay:number|null=null,run:string|null=m.run_id)=>{
      await db.query(`UPDATE gpw_missions SET status=$2,reason=$3,updated_at=now(),run_id=$4,
        next_check=now()+$5::int*interval '1 second',events=(SELECT jsonb_agg(v ORDER BY n)
          FROM (SELECT v,n FROM jsonb_array_elements(events || $6::jsonb) WITH ORDINALITY AS h(v,n) ORDER BY n DESC LIMIT 100) recent)
        WHERE id=$1`,[m.id,status,reason,run,delay,event(status,{reason,run_id:run})]);
      return true;
    };
    const wait=async()=>{
      await db.query("UPDATE gpw_missions SET next_check=now()+interval '3 seconds' WHERE id=$1",[m.id]);
      return true;
    };
    const stale=await current(m);
    if (stale) return move('blocked',stale);
    if (m.status==='planning') {
      const steps=(await db.query(stepList,[m.id])).rows;
      if (steps.length!==Object.keys(dependencies).length||steps.some(s=>['failed','blocked'].includes(s.state)))
        return move('blocked','One or more role assignments could not finish.');
      if (!steps.every(s=>s.brief)) return wait();
    }
    if (m.status==='deploying') {
      const d=(await db.query('SELECT * FROM deployments WHERE id=$1 AND environment_id=$2 AND application=$3',
        [m.deployment_id,m.environment_id,m.application])).rows[0];
      if (!d||d.status==='failed') return move('attention','Deployment failed. Check the deployment record.');
      if (d.status!=='succeeded') return wait();
      if (d.commit!==m.approved_ref) return move('attention','The deployed commit does not match the approved commit.');
    }
    if (['planning','monitoring','deploying','retrying'].includes(m.status)) {
      const run=await queueRun({...scope(m),metadata:{mission_id:m.id},exclusive:true},m.requested_by,
        {db,revision:m.base_revision,expected:m.case_keys.length});
      if (run.status===409 && run.body.run_id) return wait();
      if (!run.queued) return move('blocked',String(run.body.error||'Verification could not start.').slice(0,300));
      return move('checking',null,3,run.queued.run_id);
    }
    if (m.status!=='checking') return move('blocked','Unknown delivery state.');
    const run=await loadRun(m.run_id,true);
    if (!run || run.executions.some(e=>e.metadata?.mission_id!==m.id||e.environment_id!==m.environment_id||
        e.metadata?.application_key!==m.application||e.metadata?.gpw_revision!==m.base_revision))
      return move('blocked','Execution scope or guidance changed.');
    const summary=summarize(m.run_id,run.executions,run.results,1);
    if (['queued','running'].includes(summary.state)) return wait();
    const reviews=(await db.query(`SELECT *,available_at<=now() AS expired FROM gpw_reviews
      WHERE result_id=ANY($1::uuid[])`,[run.results.map(r=>r.id)])).rows;
    if (reviews.some(r=>!r.finished_at&&(!r.expired||r.attempts<5))) return wait();
    const matching=run.results.length===m.case_keys.length && m.case_keys.every((k:string)=>run.results.some(r=>r.case_key===k));
    let passed=matching&&summary.exit_criteria.met&&run.executions.every(e=>e.status==='passed');
    for (const r of run.results) {
      if (r.application_key!==m.application||!m.case_keys.includes(r.case_key)) return move('blocked','Unexpected case in scope.');
      const review=reviews.find(g=>g.result_id===r.id&&g.context_revision===m.base_revision&&g.finished_at&&g.finding);
      if (!review||r.status!=='passed'||!r.evidence_count) passed=false;
      await db.query(`INSERT INTO gpw_lessons(mission_id,run_id,case_key,outcome,finding,evidence_count)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [m.id,m.run_id,r.case_key,r.status,review?.finding.outcome??null,r.evidence_count]);
    }
    if (!passed) return move('attention','Require a reviewed pass with evidence for every selected case.');
    return m.monitor_minutes?move('monitoring',null,m.monitor_minutes*60):move('verified');
  });
}

export function startCoordinator() {
  let busy=false;
  return setInterval(async()=>{
    if (busy) return;
    busy=true;
    try { for (let n=0;n<8 && await advanceMission();n++) { /* bounded fair batch */ } }
    catch (err) { console.error('[GPW] coordination deferred',(err as Error).message); }
    finally { busy=false; }
  },2000).unref();
}

type Params={Params:{id:string}};
export async function missionRoutes(app:FastifyInstance) {
  // App Assistant's overview has fixed URL suffixes. Pin the application in
  // its server-side base URL and only expose the fields used by the portal.
  const portal='/api/v1/gpw/portal/:application/api/v1/';
  app.get<{Params:{application:string}}>(portal+'ui/live',async(req,reply)=>{
    const name=req.params.application;
    const ctx=await authorize(name,'brief');
    if (!ctx.ok) return reply.code(403).send(ctx);
    const live=await app.inject({method:'GET',url:'/api/v1/ui/live?limit=30&application_key='+encodeURIComponent(name),
      headers:req.headers.authorization?{authorization:req.headers.authorization}:{}});
    if (live.statusCode!==200) return reply.code(live.statusCode).send({error:'Live status unavailable.'});
    const {now,workers,executions}=live.json().data;
    const pick=(rows:Record<string,unknown>[],keys:string)=>rows.map(row=>Object.fromEntries(keys.split(' ').map(k=>[k,row[k]])));
    return {data:{now,workers:pick(workers,'id name status current_load max_concurrency last_heartbeat'),
      executions:pick(executions,'id run_id name status total done passed failed environment_name current_case_key worker_id started_at last_activity_at finished_at')}};
  });
  app.get<{Params:{application:string}}>(portal+'fix-proposals',async(req,reply)=>{
    const name=req.params.application;
    const ctx=await authorize(name,'brief');
    if (!ctx.ok) return reply.code(403).send(ctx);
    const {rows}=await query(`SELECT p.id,p.case_key,p.status,p.classification,p.created_at,p.claimed_at,p.completed_at
      FROM fix_proposals p JOIN test_cases tc ON tc.key=p.case_key JOIN applications a ON a.id=tc.application_id
      WHERE a.key=$1 ORDER BY p.created_at DESC LIMIT 50`,[name]);
    return {data:rows};
  });
  app.post('/api/v1/gpw/missions',async(req,reply)=>{
    const parsed=request.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:'Provide an objective, application, environment and 1–100 distinct case keys.'});
    const r=parsed.data;
    const decision=await authorize(r.application,'coordinate',undefined,r.objective);
    if (!decision.ok) return reply.code(403).send(decision);
    const ctx=decision.context;
    if (!ctx.actions.includes('run')||!ctx.actions.includes('brief')||!ctx.actions.includes('review')||
        (r.monitor_minutes&&!ctx.actions.includes('schedule'))) return reply.code(403).send({error:'Required application permissions are disabled.'});
    const env=(await query(`SELECT e.id,a.id AS app FROM environments e CROSS JOIN applications a WHERE
      e.key=$1 AND a.key=$2 AND e.status='active' AND e.config->'applications' @> jsonb_build_array(a.key)`,
      [r.environment,r.application])).rows[0];
    if (!env) return reply.code(409).send({error:'Select an active environment assigned to this application.'});
    const plan=await queueRun({...scope(r),dry_run:true},req.actor?.id);
    if (plan.status!==200) return reply.code(plan.status).send(plan.body);
    if (plan.body.data.total_cases!==r.case_keys.length) return reply.code(422).send({error:'Every selected case must be runnable on this environment.'});
    const knowledge=await learn(ctx,r.objective,r.environment,r.case_keys);
    const data=await withTransaction(async db=>{
      const actor=req.actor?.id??null;
      const m=(await db.query(`INSERT INTO gpw_missions(application_id,environment_id,objective,revision,base_revision,case_keys,
        requested_workers,requested_by,knowledge,monitor_minutes,events)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,status,revision`,
        [env.app,env.id,r.objective,ctx.revision,plan.body.data.context_revision,r.case_keys,r.requested_workers,
          actor,knowledge,r.monitor_minutes,event('planning',{actor})])).rows[0];
      for (const [role,deps] of Object.entries(dependencies)) await db.query(
        `INSERT INTO gpw_assignments(mission_id,application_id,objective,revision,role,dependencies,requested_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,[m.id,env.app,r.objective,ctx.revision,role,deps,actor]);
      return m;
    });
    await audit(req,'gpw.mission','gpw_mission',data.id,{application:r.application,environment:r.environment});
    return reply.code(202).send({data});
  });
  app.get<{Querystring:{application:string;q?:string}}>('/api/v1/gpw/cases',async(req,reply)=>{
    const {application,q=''}=req.query;
    const decision=await authorize(application,'plan');
    if (!decision.ok) return reply.code(403).send(decision);
    const {rows}=await query(`SELECT tc.key,tc.name FROM test_cases tc JOIN applications a ON tc.application_id=a.id
      WHERE a.key=$1 AND tc.lifecycle='active' AND tc.automation_status='automated'
        AND position(lower($2) in lower(tc.key||' '||tc.name))>0 ORDER BY tc.key LIMIT 25`,[application,q.slice(0,100)]);
    return {data:rows};
  });
  app.get<{Querystring:{application:string}}>('/api/v1/gpw/missions',async(req,reply)=>{
    const name=req.query.application;
    const decision=await authorize(name,'coordinate');
    if (!decision.ok) return reply.code(403).send(decision);
    const {rows}=await query(`SELECT m.id,m.objective,m.status,m.run_id,m.updated_at,e.key AS environment
      FROM gpw_missions m JOIN applications a ON m.application_id=a.id JOIN environments e ON m.environment_id=e.id
      WHERE a.key=$1 ORDER BY m.updated_at DESC LIMIT 30`,[name]);
    const environments=(await query(`SELECT key,name FROM environments WHERE status='active'
      AND config->'applications' @> jsonb_build_array($1::text) ORDER BY key`,[name])).rows;
    return {data:{missions:rows,environments}};
  });
  app.get<Params>('/api/v1/gpw/missions/:id',async(req,reply)=>{
    const m=(await query(select+' WHERE m.id::text=$1',[req.params.id])).rows[0];
    if (!m) return reply.code(404).send({error:'Delivery not found.'});
    const problem=await current(m);
    if (problem) return reply.code(409).send({error:problem});
    const steps=(await query(stepList,[m.id])).rows;
    const lessons=(await query('SELECT * FROM gpw_lessons WHERE mission_id=$1 ORDER BY recorded_at DESC LIMIT 100',[m.id])).rows;
    return {data:{...m,steps,lessons}};
  });
  app.post<Params>('/api/v1/gpw/missions/:id/control',async(req,reply)=>{
    const control=z.strictObject({action:z.enum(['stop','retry']),application:key}).safeParse(req.body);
    if (!control.success) return reply.code(400).send({error:'Select stop or retry.'});
    const {application,action}=control.data;
    const stopping=action==='stop';
    const allowed=stopping?['planning','monitoring','checking','retrying','attention','blocked']:['attention','verified'];
    const status=stopping?'stopped':'retrying';
    const {rows}=await query(`UPDATE gpw_missions m SET status=$3,reason=NULL,updated_at=now(),
        next_check=CASE WHEN $4 THEN NULL ELSE now() END,events=events||$5::jsonb FROM applications a
        WHERE m.id::text=$1 AND a.id=m.application_id AND a.key=$2 AND m.status=ANY($6)
        AND ($4 OR m.deployment_id IS NULL OR EXISTS(SELECT 1 FROM deployments d WHERE d.id=m.deployment_id
          AND d.status='succeeded' AND d.commit=m.approved_ref)) RETURNING m.id,m.status,m.run_id`,
      [req.params.id,application,status,stopping,event(status,{actor:req.actor?.id}),allowed]);
    if (!rows.length) return reply.code(409).send({error:'Transition unavailable.'});
    await audit(req,'gpw.'+action,'gpw_mission',req.params.id,{application});
    return {data:rows[0]};
  });

  // A signed release decision is required even on developer installations
  // which otherwise accept anonymous test requests. Never accept dev headers.
  app.post<Params>('/api/v1/gpw/missions/:id/release',async(req,reply)=>{
    const token=req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    const actor=token&&await verifyBearer(token);
    if (!actor||!actor.roles.some(r=>['test_admin','release_manager'].includes(r)))
      return reply.code(403).send({error:'Signed release approval required.'});
    const parsed=release.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:'Provide the revision, ticket and full commit IDs.'});
    const r=parsed.data;
    const m=(await query(select+' WHERE m.id::text=$1',[req.params.id])).rows[0];
    if (!m) return reply.code(404).send({error:'Delivery not found.'});
    const auth=await authorize(m.application,'deploy',r.revision,m.objective);
    if (!auth.ok) return reply.code(403).send(auth);
    if (m.revision!==r.revision||await current(m)) return reply.code(409).send({error:'Review current guidance first.'});
    const rollback=r.operation==='rollback';
    if (rollback ? (m.operation!=='deploy'||r.commit!==m.rollback_ref||!['verified','monitoring','attention'].includes(m.status))
       : (!['verified','monitoring'].includes(m.status)||!r.rollback_commit||r.rollback_commit===r.commit))
      return reply.code(409).send({error:'Require verified checks and a distinct rollback commit, or select the recorded rollback.'});
    const reserved=await query(`UPDATE gpw_missions SET status='dispatching',operation=$3,approved_ref=$4,rollback_ref=$5,
      events=events||$6::jsonb,updated_at=now(),next_check=NULL WHERE id=$1 AND status=$2 AND run_id=$7
      AND NOT EXISTS (SELECT 1 FROM executions WHERE environment_id=$8 AND status IN ('queued','preparing','running'))
      AND NOT EXISTS (SELECT 1 FROM deployments WHERE environment_id=$8 AND status IN ('queued','deploying'))`,
      [m.id,m.status,r.operation,r.commit,rollback?null:r.rollback_commit,event('dispatching',{...r,actor:actor.id}),m.run_id,m.environment_id]);
    if (!reserved.rowCount) return reply.code(409).send({error:'Delivery or environment is busy.'});
    await audit(req,'gpw.'+r.operation,'gpw_mission',m.id,{...r,actor:actor.id});
    const outcome=await createDeployment({environment:m.environment_id,application:m.application,mode:'deploy_only',
      ref:r.commit,teardown_after_run:false,requested_by:actor.id},actor.id);
    const accepted=outcome.status===202;
    const status=accepted?'deploying':'blocked';
    await query(`UPDATE gpw_missions SET status=$2,deployment_id=$3,reason=$4,updated_at=now(),events=events||$5::jsonb,
      next_check=CASE WHEN $2='deploying' THEN now() ELSE NULL END WHERE id=$1 AND status='dispatching'`,
      [m.id,status,outcome.body.data?.id,accepted?null:'Deployment refused. Check environment configuration.',event(status,{deployment_id:outcome.body.data?.id})]);
    return reply.code(outcome.status).send(accepted?{data:{status,deployment_id:outcome.body.data.id}}:{error:'Deployment refused.'});
  });
}
