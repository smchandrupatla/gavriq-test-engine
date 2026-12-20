/** App Assist delegates scoped runs through the normal planner. GPWs claim
 * reviews separately so they can finish even after the runner disconnects. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { authorize, blocked, modelGuidance, statusOf } from '../gpw-context.js';
import { audit } from '../middleware/rbac.js';
import { claimReviews, completion, finishReviews } from '../gpw-jobs.js';
import { destination, publishNext } from '../gpw-confluence.js';
import { canDiagnose, diagnose } from '../gpw-diagnosis.js';
import { loadRun, onlineWorkers, queueRun, summarize } from './trigger.js';
import { findCaseSource } from './catalog-source.js';
import type { Finding } from '../../../worker/src/qa-analysis.js';

const ref = z.string().trim().min(1).max(250);
const task = z.object({
  kind:z.enum(['qa.run','qa.plan']),
  application:ref, environment:ref, requested_workers:z.number().int().min(1).max(60).optional(),
  reason:z.string().max(300).optional(),
  scope:z.strictObject({
    case_keys:z.array(ref).min(1).optional(), suites:z.array(ref).min(1).optional(),
    tags:z.array(ref).min(1).optional(), methods:z.array(ref).min(1).optional(),
    test_types:z.array(ref).min(1).optional(),
    last_result:z.array(z.enum(['passed','failed','skipped','never_run'])).min(1).optional(),
  }),
}).strict();

/** A mixed run group must never borrow the authority of its first member. */
async function reviewContext(run:NonNullable<Awaited<ReturnType<typeof loadRun>>>) {
  const key=run.executions[0]?.metadata?.application_key;
  if (!key || run.executions.some(e=>e.metadata?.application_key!==key) ||
      run.results.some(r=>r.application_key!==key)) return blocked('Run has no unique application.');
  return authorize(key,'review');
}

export async function gpwRoutes(app:FastifyInstance) {
  app.post('/api/v1/gpw/claim', async (req,reply) => {
    const input = z.object({worker_id:ref}).safeParse(req.body);
    if (!input.success) return reply.code(400).send({error:'Worker ID required'});
    const data = await claimReviews(input.data.worker_id);
    return data.length ? {data} : reply.code(204).send();
  });
  app.post('/api/v1/gpw/complete', async (req,reply) => {
    const input = completion.safeParse(req.body);
    if (!input.success) return reply.code(400).send({error:'Invalid review'});
    const accepted = await finishReviews(input.data);
    return {data:{accepted, stale:input.data.reviews.length-accepted}};
  });
  app.post('/api/v1/gpw/tasks', async (req,reply) => {
    const input = task.safeParse(req.body);
    if (!input.success) return reply.code(400).send({error:'Expected qa.plan or qa.run with application, environment and scope'});
    const {kind,...args} = input.data;
    const result = await queueRun({...args,dry_run:kind==='qa.plan',trigger_source:'app-assist'},req.actor?.id);
    if (result.queued) {
      await audit(req,'gpw.run','application',result.queued.application_id,result.queued);
      result.body.data.report_url = '/api/v1/gpw/runs/' + result.queued.run_id;
    }
    return reply.code(result.status).send(result.body);
  });

  // A run can span many workers. Return each worker's latest observation for
  // each case, retaining fan-out failures even if another worker passed.
  app.get<{Params:{id:string}}>('/api/v1/gpw/runs/:id',async (req,reply) => {
    const run = await loadRun(req.params.id,true);
    if (!run) return reply.code(404).send({error:'Run not found'});
    const decision=await reviewContext(run);
    if (!decision.ok) return reply.code(403).send(decision);
    const summary = summarize(req.params.id,run.executions,run.results,await onlineWorkers());
    const {rows} = await query(
      `SELECT g.result_id,g.worker_id,g.finding,g.diagnosis,g.finished_at,g.attempts,g.context_revision,
         g.available_at<=now() AS expired, p.state AS publication,p.page_url,p.last_error
       FROM gpw_reviews g LEFT JOIN gpw_publications p ON p.issue_key=g.issue_key
       WHERE result_id=ANY($1::uuid[])`,[run.results.map(r=>r.id)]);
    const reviews = new Map(rows.map(x=>[x.result_id,x]));
    const executions = new Map(run.executions.map(e=>[e.id,e]));
    const items = run.results.map(r=>{
      const job = reviews.get(r.id);
      const stale=job?.finished_at && job.context_revision!==decision.context.revision;
      const finding: Finding | undefined = stale ? undefined : job?.finding;
      const execution = executions.get(r.execution_id);
      return {
        result_id:r.id, case_key:r.case_key, case_name:r.case_name, case_id:r.test_case_id,
        execution_id:r.execution_id, worker:execution?.worker_id, reviewer:job?.worker_id,
        status:r.status, duration_ms:r.duration_ms, classification:r.classification,stored_evidence:r.evidence_count,
        evidence_url:'/api/v1/execution-results/'+r.id+'/steps', finding,
        context_revision:job?.context_revision,
        review_status:!job?'unreviewed':stale?'stale':finding?'reviewed':job.attempts>=5 && job.expired?'failed':job.expired?'queued':'reviewing',
        diagnosis:stale?undefined:job?.diagnosis, publication:job?.publication, page_url:job?.page_url, publication_error:job?.last_error,
      };
    });
    const reviewed = items.filter(i=>i.finding).length;
    const repeats = items.filter(i=>i.finding?.outcome==='repeat').length;
    const failures = items.filter(i=>['failed','error','timed_out'].includes(i.status));
    const ready = summary.verdict==='pass' && !failures.length && summary.totals.skipped===0 && items.length===summary.totals.cases &&
      summary.exit_criteria.met && reviewed===items.length && run.executions.every(e=>e.status==='passed');
    const focus = items.filter(i=>i.status!=='passed'||!i.stored_evidence||i.review_status!=='reviewed').slice(0,10).map(i=>({
      case_key:i.case_key, action:!i.stored_evidence?'Recover the stored evidence or rerun this case.':
        i.finding?.next_step || 'Inspect the recorded evidence and review status.',
      acceptance:'Rerun this case on the same environment and confirm a pass with evidence.',
      evidence_url:i.evidence_url,
    }));
    return {data:{...summary,context:statusOf(decision),reviewed,repeats,failures:failures.length,
      assessment:ready?'checks_passed':failures.length?'investigate':'incomplete',
      publishing_configured:decision.context.actions.includes('publish') && !!destination(summary.application),
      briefing:[
        {title:'Scope',points:[summary.application,summary.environment,summary.totals.cases+' planned cases']},
        {title:'Results',points:[summary.totals.passed+' passed',failures.length+' failed',repeats+' recurring',reviewed+' reviewed']},
        {title:'Follow-up',points:focus.map(x=>x.case_key+' — '+x.action)},
      ],focus,items}};
  });

  // Backfill missing reviews and replace obsolete assessments on request.
  // A current finding or a live lease remains untouched.
  app.post<{Params:{id:string}}>('/api/v1/gpw/runs/:id/review',async (req,reply)=>{
    const run = await loadRun(req.params.id,true);
    if (!run) return reply.code(404).send({error:'Run not found'});
    const decision=await reviewContext(run);
    if (!decision.ok) return reply.code(403).send(decision);
    const result = await query(
      `INSERT INTO gpw_reviews (result_id) SELECT unnest($1::uuid[])
       ON CONFLICT (result_id) DO UPDATE SET attempts=0,available_at=now(),lease=NULL,
         context_revision=NULL,finished_at=NULL,finding=NULL,diagnosis=NULL,issue_key=NULL
       WHERE (gpw_reviews.finished_at IS NULL AND gpw_reviews.attempts>=5 AND gpw_reviews.available_at<=now())
          OR (gpw_reviews.finished_at IS NOT NULL AND gpw_reviews.context_revision IS DISTINCT FROM $2)`,
      [run.results.map(r=>r.id),decision.context.revision]);
    await audit(req,'gpw.review','run',req.params.id,{queued:result.rowCount});
    return reply.code(202).send({data:{queued:result.rowCount}});
  });

  app.post<{Params:{id:string}}>('/api/v1/gpw/results/:id/diagnose',async (req,reply)=>{
    if (!z.string().uuid().safeParse(req.params.id).success) return reply.code(400).send({error:'Invalid result'});
    if (!canDiagnose()) return reply.code(409).send({error:'GPW model diagnosis is not configured'});
    const {rows}=await query(
      `SELECT g.finding,g.diagnosis,g.context_revision,a.key AS application,env.key AS environment,tc.key AS case_key,
              er.duration_ms,tc.execution_method AS method,er.status,e.metadata->>'application_version' AS version
       FROM gpw_reviews g JOIN execution_results er ON er.id=g.result_id JOIN executions e ON e.id=er.execution_id
       JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
       LEFT JOIN environments env ON env.id=e.environment_id
       WHERE g.result_id=$1 AND g.finished_at IS NOT NULL AND er.status IN ('failed','error','timed_out')`,[req.params.id]);
    const r=rows[0];
    if (!r) return reply.code(404).send({error:'Reviewed failure not found'});
    const decision=await authorize(r.application,'diagnose',r.context_revision);
    if (!decision.ok) return reply.code(403).send(decision);
    if (r.diagnosis) return {data:r.diagnosis};
    try {
      const result=await diagnose(r as Parameters<typeof diagnose>[0],undefined,modelGuidance(decision.context));
      const current=await authorize(r.application,'diagnose',r.context_revision);
      if (!current.ok) return reply.code(409).send(current);
      const saved=await query('UPDATE gpw_reviews SET diagnosis=coalesce(diagnosis,$2::jsonb) WHERE result_id=$1 AND context_revision=$3 RETURNING diagnosis',
        [req.params.id,JSON.stringify(result),r.context_revision]);
      if (!saved.rowCount) return reply.code(409).send({error:'Assessment changed during diagnosis.'});
      await audit(req,'gpw.diagnose','execution_result',req.params.id);
      return {data:saved.rows[0]?.diagnosis};
    } catch {
      return reply.code(502).send({error:'The analyst could not complete this diagnosis. The recorded QA review is available.'});
    }
  });

  app.post<{Params:{id:string}}>('/api/v1/gpw/results/:id/publish',async (req,reply)=>{
    if (!z.string().uuid().safeParse(req.params.id).success) return reply.code(400).send({error:'Invalid result'});
    const {rows}=await query(
      `SELECT g.issue_key,g.context_revision,a.key AS app FROM gpw_reviews g
       JOIN execution_results er ON er.id=g.result_id JOIN test_cases tc ON tc.id=er.test_case_id
       JOIN applications a ON a.id=tc.application_id WHERE g.result_id=$1 AND g.issue_key IS NOT NULL`,[req.params.id]);
    if (!rows[0]) return reply.code(404).send({error:'Reviewed failure not found'});
    const decision=await authorize(rows[0].app,'publish',rows[0].context_revision);
    if (!decision.ok) return reply.code(403).send(decision);
    if (!destination(rows[0].app)) return reply.code(409).send({error:'Confluence is not configured for this application'});
    if (decision.context.require_evidence && !(await query(
      'SELECT 1 FROM gpw_stored_evidence WHERE execution_result_id=$1 LIMIT 1',[req.params.id])).rowCount)
      return reply.code(403).send(blocked('Application requires stored evidence before publication.'));
    const queued=await query(
      `INSERT INTO gpw_publications(issue_key,application_key,latest_result,observed_at)
       SELECT g.issue_key,$2,er.id,er.created_at FROM gpw_reviews g JOIN execution_results er ON er.id=g.result_id
       WHERE g.issue_key=$1 ORDER BY er.created_at DESC LIMIT 1
       ON CONFLICT (issue_key) DO UPDATE SET state='pending',attempts=0,next_attempt=now(),last_error=NULL
       WHERE gpw_publications.state='failed'`,[rows[0].issue_key,rows[0].app]);
    await audit(req,'gpw.publish','execution_result',req.params.id,{queued:queued.rowCount});
    return reply.code(202).send({data:{queued:queued.rowCount}});
  });

  app.post<{Params:{id:string}}>('/api/v1/gpw/results/:id/propose',async (req,reply)=>{
    if (!z.string().uuid().safeParse(req.params.id).success) return reply.code(400).send({error:'Invalid result'});
    const {rows} = await query(
      `SELECT tc.key,coalesce(e.metadata->>'run_group',e.id::text) AS run_id, g.finding,g.context_revision,
       a.key AS application,EXISTS(SELECT 1 FROM gpw_stored_evidence ev WHERE ev.execution_result_id=er.id) AS has_evidence
       FROM gpw_reviews g JOIN execution_results er ON er.id=g.result_id JOIN executions e ON e.id=er.execution_id
       JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
       WHERE g.result_id=$1 AND g.finished_at IS NOT NULL
       AND er.status IN ('failed','error','timed_out')`,[req.params.id]);
    const r = rows[0];
    if (!r) return reply.code(404).send({error:'Reviewed failure not found'});
    const decision=await authorize(r.application,'propose',r.context_revision);
    if (!decision.ok) return reply.code(403).send(decision);
    if (decision.context.require_evidence && !r.has_evidence) return reply.code(403).send(blocked('Application requires evidence before proposing a change.'));
    const source = findCaseSource(r.key);
    if (!source) return reply.code(422).send({error:'No editable catalogue source for this case'});
    const inserted = await query(
      `INSERT INTO fix_proposals(run_id,attempt,case_key,source_file,signature,rationale_inputs)
       VALUES($1,0,$2,$3,$4,$5::jsonb)
       ON CONFLICT (case_key) WHERE status IN ('pending','claimed') DO NOTHING RETURNING id`,
      ['gpw-'+req.params.id,r.key,source.file,'gpw:'+req.params.id,JSON.stringify({source:'gpw',run_id:r.run_id,result_id:req.params.id,
        application:r.application,revision:r.context_revision,finding:r.finding})]);
    if (!inserted.rowCount) return reply.code(409).send({error:'A proposal for this case is already pending'});
    await audit(req,'gpw.propose','execution_result',req.params.id,{proposal:inserted.rows[0]?.id});
    return reply.code(202).send({data:inserted.rows[0]});
  });

  if (process.env.GPW_CONFLUENCE_TARGETS) {
    let busy=false;
    const timer=setInterval(async ()=>{
      if (busy) return;
      busy=true;
      try { await publishNext(); } catch { app.log.warn('GPW publication deferred'); }
      finally { busy=false; }
    },2000);
    timer.unref();
    app.addHook('onClose',async ()=>{clearInterval(timer);});
  }
}
