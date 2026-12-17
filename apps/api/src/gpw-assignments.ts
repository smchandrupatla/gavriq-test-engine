/** Read-only SDLC briefs run on the same pool as QA. The worker receives
 * bounded document excerpts and symbol names, without source file bodies. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from './db/client.js';
import { audit } from './middleware/rbac.js';
import { authorize, safeReading, statusOf, type Context } from './gpw-context.js';
import { prepareAssignment, roleSchema, roles, type Source } from '../../worker/src/gpw-roles.js';
import { createHash } from 'node:crypto';

const request = z.strictObject({application:z.string().trim().min(1).max(250),role:roleSchema,objective:z.string().trim().min(3).max(1000)});
const worker = z.string().trim().min(1).max(250);
const complete = z.strictObject({worker_id:worker,lease:z.string().uuid(),revision:z.string().length(64),
  brief:z.object({role:roleSchema,application:z.string(),objective:z.string(),revision:z.string(),deliverable:z.string(),
    steps:z.array(z.string()),requirements:z.array(z.string()),limits:z.array(z.string()),
    documents:z.array(z.object({kind:z.string(),path:z.string(),sha256:z.string(),heading:z.string().optional(),line:z.number(),extract:z.string().max(550)})),
    code:z.array(z.object({path:z.string(),sha256:z.string(),score:z.number(),symbols:z.array(z.object({name:z.string(),line:z.number()}))})).max(5)})});

/** Preserve original line numbers for citations while omitting implementation
 * bodies, long document sections and credentials from the worker handoff. */
export function assignmentSources(ctx:Context):Source[] {
  return ctx.sources.map(source=>{
    let budget=600;
    const text = source.text.split('\n').map(line=>{
      if (source.kind==='code') return line.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const)\s+[\w$]+/)?.[0] || '';
      if (/^#{1,4} /.test(line)) budget=600;
      if (!safeReading(line)) return '';
      const part = line.slice(0,budget);
      budget-=part.length;
      return part;
    }).join('\n');
    return {...source,text};
  });
}

/** Enqueue, lease and finish role briefs. A changed repository retires an
 * assignment instead of silently substituting a different application view. */
export async function assignmentRoutes(app:FastifyInstance) {
  app.get<{Params:{application:string}}>('/api/v1/gpw/context/:application',async(req,reply)=>{
    const name=req.params.application;
    const {rows}=await query('SELECT key FROM applications WHERE key=$1',[name]);
    if (!rows.length) return reply.code(404).send({error:'Application not found'});
    const decision=await authorize(name,'brief');
    return {data:{...statusOf(decision),roles:Object.entries(roles).map(([id,r])=>({id,title:r.title}))}};
  });

  app.post('/api/v1/gpw/assignments',async(req,reply)=>{
    const parsed=request.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:'Provide an application, supported role and objective.'});
    const {application,role,objective}=parsed.data;
    const decision=await authorize(application,'brief',undefined,objective);
    if (!decision.ok) return reply.code(403).send(decision);
    const {rows}=await query(
      `INSERT INTO gpw_assignments(application_id,role,objective,revision,requested_by)
       SELECT id,$2,$3,$4,$5 FROM applications WHERE key=$1 RETURNING id,role,revision`,
      [application,role,objective,decision.context.revision,req.actor?.id ?? null]);
    if (!rows.length) return reply.code(404).send({error:'Application not found'});
    await audit(req,'gpw.assignment','gpw_assignment',rows[0]!.id,{application,role,revision:decision.context.revision});
    return reply.code(202).send({data:{...rows[0],status:'queued'}});
  });

  app.get<{Params:{id:string}}>('/api/v1/gpw/assignments/:id',async(req,reply)=>{
    const {rows}=await query(
      `SELECT g.id,g.role,g.objective,g.worker_id,g.revision,g.created_at,g.finished_at,g.brief,g.blocked_reason,
        a.key AS application,CASE WHEN g.blocked_reason IS NOT NULL THEN 'blocked' WHEN g.finished_at IS NOT NULL THEN 'ready'
        WHEN g.available_at>now() THEN 'working' WHEN g.attempts>=5 THEN 'failed' ELSE 'queued' END AS status
       FROM gpw_assignments g JOIN applications a ON a.id=g.application_id WHERE g.id::text=$1`,[req.params.id]);
    const row=rows[0];
    if (!row) return reply.code(404).send({error:'Assignment not found'});
    const decision=await authorize(row.application,'brief',row.revision,row.objective);
    if (!decision.ok) return {data:{...row,status:'blocked',blocked_reason:decision.error,brief:null}};
    return {data:row};
  });

  app.post('/api/v1/gpw/assignments/claim',async(req,reply)=>{
    const parsed=z.object({worker_id:worker}).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:'Worker ID required'});
    const {rows}=await query(
      `WITH next AS (SELECT id FROM gpw_assignments work WHERE finished_at IS NULL AND available_at<=now() AND attempts<5
         AND (mission_id IS NULL OR (EXISTS (SELECT 1 FROM gpw_missions m WHERE m.id=work.mission_id AND m.status='planning')
           AND NOT EXISTS (SELECT 1 FROM unnest(work.dependencies) dep WHERE NOT EXISTS
             (SELECT 1 FROM gpw_assignments done WHERE done.mission_id=work.mission_id AND done.role=dep
               AND done.finished_at IS NOT NULL AND done.brief IS NOT NULL AND done.blocked_reason IS NULL))))
         AND EXISTS (SELECT 1 FROM workers WHERE id=$1 AND capabilities ? 'sdlc.brief'
           AND status IN ('online','busy') AND last_heartbeat>now()-interval '60 seconds' FOR SHARE)
         ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       UPDATE gpw_assignments g SET lease=gen_random_uuid(),worker_id=$1,available_at=now()+interval '90 seconds',attempts=attempts+1
       FROM next,applications a WHERE g.id=next.id AND g.application_id=a.id RETURNING g.*,a.key AS application`,[parsed.data.worker_id]);
    const row=rows[0];
    if (!row) return reply.code(204).send();
    const decision=await authorize(row.application,'brief',row.revision,row.objective);
    if (!decision.ok) {
      await query('UPDATE gpw_assignments SET finished_at=now(),blocked_reason=$3 WHERE id=$1 AND lease=$2',[row.id,row.lease,decision.error]);
      return reply.code(204).send();
    }
    const {application,revision,guidance}=decision.context;
    const mission=row.mission_id && (await query(
      `SELECT knowledge,e.key AS environment FROM gpw_missions m JOIN environments e ON e.id=m.environment_id
       WHERE m.id=$1 AND m.status='planning'`,[row.mission_id])).rows[0];
    if (row.mission_id && !mission) return reply.code(204).send();
    const delivery=mission ? {...mission.knowledge,environment:mission.environment,dependencies:row.dependencies}:undefined;
    const data={id:row.id,lease:row.lease,role:row.role,objective:row.objective,application,revision,guidance,delivery,sources:assignmentSources(decision.context)};
    const expected=complete.shape.brief.parse(prepareAssignment(data));
    const digest=createHash('sha256').update(JSON.stringify(expected)).digest('hex');
    const issued=await query('UPDATE gpw_assignments SET brief_digest=$3 WHERE id=$1 AND lease=$2 AND finished_at IS NULL',
      [row.id,row.lease,digest]);
    return issued.rowCount?{data}:reply.code(204).send();
  });

  app.post<{Params:{id:string}}>('/api/v1/gpw/assignments/:id/complete',async(req,reply)=>{
    const parsed=complete.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:'Invalid SDLC brief'});
    const {worker_id,lease,revision,brief}=parsed.data;
    const decision=await authorize(brief.application,'brief',revision,brief.objective);
    if (!decision.ok) return reply.code(409).send(decision);
    const result=await query(
      `UPDATE gpw_assignments g SET finished_at=now(),brief=$5::jsonb FROM applications a
       WHERE g.id::text=$1 AND g.worker_id=$2 AND g.lease=$3 AND g.revision=$4 AND g.available_at>now()
       AND g.brief_digest=$9 AND (g.mission_id IS NULL OR EXISTS(SELECT 1 FROM gpw_missions m WHERE m.id=g.mission_id AND m.status='planning'))
       AND g.finished_at IS NULL AND g.application_id=a.id AND a.key=$6 AND g.role=$7 AND g.objective=$8 RETURNING g.id`,
      [req.params.id,worker_id,lease,revision,JSON.stringify({...brief,revision}),brief.application,brief.role,brief.objective,
        createHash('sha256').update(JSON.stringify(brief)).digest('hex')]);
    if (!result.rowCount) return reply.code(409).send({error:'Stale assignment'});
    return {data:{status:'ready'}};
  });
}
