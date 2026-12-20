set search_path=test_engine;
with minutes as (select generate_series(date_trunc('minute', now()-interval '24 hours'), now(), interval '1 minute') m),
busy as (
  select m.m, count(distinct x.worker_id) w, count(distinct r.id) cs
  from minutes m join execution_results r on r.started_at <= m.m and r.finished_at > m.m and r.started_at > now()-interval '25 hours'
  join executions x on x.id=r.execution_id and x.worker_id is not null
  group by m.m)
select 'peak distinct workers busy in one minute (24h)' k, max(w)::text v from busy
union all select 'peak cases in flight in one minute (24h)', max(cs)::text from busy
union all select 'minutes with >=30 workers busy (of 1440)', count(*) filter (where w>=30)::text from busy
union all select 'minutes with >=1 worker busy', count(*)::text from busy;
select 'fix-fixed cases now passing', count(*) from (select distinct case_key from fix_proposals where status='applied' and coalesce(rationale_inputs->>'source','') not in ('periodic_review','quality_review','gpw')) f join test_cases c on c.key=f.case_key
 where (select r.status::text from execution_results r join executions x on x.id=r.execution_id where r.test_case_id=c.id and x.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69' and r.status in ('passed','failed','error','timed_out') order by r.created_at desc limit 1)='passed';
select 'running executions now', count(*) from executions where status='running';
select 'queued executions now', count(*) from executions where status in ('queued','preparing');
