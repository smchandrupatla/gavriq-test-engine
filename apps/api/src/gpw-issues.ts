/** Local incident register derived from stored reviews. Retention remains
 * application controlled. Returning a ticket never sends it to Confluence. */
import type { FastifyInstance } from 'fastify';
import { query } from './db/client.js';
import { authorize } from './gpw-context.js';
import { destination } from './gpw-confluence.js';

export async function issueRoutes(app:FastifyInstance) {
  app.get<{Params:{application:string};Querystring:{before?:string;environment?:string}}>(
    '/api/v1/gpw/issues/:application',async(req,reply)=>{
    const application=req.params.application;
    const auth=await authorize(application,'review');
    if (!auth.ok) return reply.code(403).send(auth);
    const {environment,before}=req.query;
    if (before&&!/^[a-f0-9]{64}$/.test(before)) return reply.code(400).send({error:'Invalid issue cursor.'});
    // Keep the case, environment and actual application in scope even for old
    // imports. A later pass is evidence of recovery, never proof of root cause.
    const {rows}=await query(`WITH failures AS (
      SELECT g.issue_key,g.result_id,g.context_revision,g.finding,g.review_digest,r.test_case_id,
        tc.key AS case_key,r.created_at,r.classification,e.environment_id,env.key AS environment,
        coalesce(e.metadata->>'run_group',e.id::text) AS run_id
      FROM gpw_reviews g JOIN execution_results r ON r.id=g.result_id
      JOIN executions e ON e.id=r.execution_id JOIN test_cases tc ON tc.id=r.test_case_id
      JOIN applications a ON a.id=tc.application_id JOIN environments env ON env.id=e.environment_id
      WHERE a.key=$1 AND coalesce(e.metadata->>'application_key',a.key)=a.key AND ($2::text IS NULL OR env.key=$2)
        AND g.finished_at IS NOT NULL AND g.issue_key IS NOT NULL AND r.status IN ('failed','error','timed_out')
    ), groups AS (
      SELECT issue_key,count(distinct run_id)::int AS occurrences,min(created_at) AS first_seen,max(created_at) AS last_seen
      FROM failures GROUP BY issue_key
    ), ordered AS (
      SELECT *,row_number() OVER (ORDER BY last_seen DESC,issue_key) AS n, count(*) over()::int AS total FROM groups
    ), page AS (
      SELECT * FROM ordered WHERE $3::text IS NULL OR n>(SELECT n FROM ordered WHERE issue_key=$3) ORDER BY n LIMIT 21
    )
    SELECT p.*,f.case_key,f.environment,f.run_id,f.result_id,f.classification,f.context_revision,
      f.finding->>'next_step' AS next_step,f.finding->>'confidence' AS confidence,f.finding->>'observation' AS observation,
      f.review_digest IS NOT NULL AS sealed,
      EXISTS(SELECT 1 FROM gpw_stored_evidence WHERE execution_result_id=f.result_id) AS evidence,
      recovery.run_id AS later_pass,pub.state AS publication,pub.page_url,pub.last_error
    FROM page p JOIN LATERAL (
      SELECT * FROM failures WHERE issue_key=p.issue_key ORDER BY created_at DESC,result_id DESC LIMIT 1
    ) f ON true LEFT JOIN gpw_publications pub ON pub.issue_key=p.issue_key AND pub.application_key=$1
      AND pub.latest_result=f.result_id
    LEFT JOIN LATERAL (
      SELECT coalesce(e.metadata->>'run_group',e.id::text) AS run_id
      FROM execution_results r JOIN executions e ON e.id=r.execution_id JOIN gpw_reviews g ON g.result_id=r.id
      WHERE r.test_case_id=f.test_case_id AND e.environment_id=f.environment_id AND r.created_at>f.created_at
        AND coalesce(e.metadata->>'application_key',$1)=$1 AND coalesce(e.metadata->>'run_group',e.id::text)<>f.run_id
        AND r.status='passed' AND g.finished_at IS NOT NULL AND g.context_revision=$4
        AND EXISTS(SELECT 1 FROM gpw_stored_evidence WHERE execution_result_id=r.id)
      ORDER BY r.created_at DESC LIMIT 1
    ) recovery ON true ORDER BY p.n`,[application,environment||null,before||null,auth.context.revision]);
    const issues=rows.slice(0,20).map(r=>{
      const stale=auth.context.revision!==r.context_revision;
      const state=stale?'reassess':!r.evidence?'missing_evidence':r.later_pass?'later_pass':r.occurrences>1?'recurring':'investigate';
      return {id:r.issue_key,case_key:r.case_key,environment:r.environment,state,run_id:r.run_id,
        result_id:r.result_id,occurrences:r.occurrences,first_seen:r.first_seen,last_seen:r.last_seen,
        later_pass:r.later_pass,classification:r.classification,review_integrity:r.sealed?'verified':'legacy',
        observation:stale?undefined:r.observation,confidence:stale?undefined:r.confidence,next_step:stale?undefined:r.next_step,
        publication:r.publication||'local',page_url:stale?undefined:r.page_url,publication_error:r.last_error};
    });
    return {data:{application,total:rows[0]?.total||0,issues,next:rows.length>20?issues.at(-1)?.id:null,
      publishing_configured:auth.context.actions.includes('publish')&&!!destination(application)}};
  });
}
