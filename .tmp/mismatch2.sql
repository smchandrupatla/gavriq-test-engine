set search_path=test_engine;
create temp table sk as
select c.id, c.key, r.id rid, r.created_at, r.message, r.execution_id, x.trigger_source, x.status xstatus, x.requested_by
from test_cases c join applications a on a.id=c.application_id and a.name='Sand Bench'
join lateral (select r.* from execution_results r join executions x2 on x2.id=r.execution_id where r.test_case_id=c.id and x2.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69' order by r.created_at desc limit 1) r on true
join executions x on x.id=r.execution_id
where c.lifecycle='active' and r.status='skipped';
select left(regexp_replace(coalesce(message,''),'\s+',' ','g'),110) msg, count(*) from sk group by 1 order by 2 desc limit 6;
select trigger_source, xstatus, count(*) from sk group by 1,2 order by 3 desc limit 8;
select to_char(date_trunc('hour',created_at),'MM-DD HH24h') hr, count(*) from sk group by 1 order by 1 desc limit 8;
select 'had an earlier pass' k, count(*) from sk s where exists (select 1 from execution_results r join executions x on x.id=r.execution_id where r.test_case_id=s.id and r.status='passed' and x.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69');
select 'had an earlier failure as last real verdict' k, count(*) from sk s where (select r.status::text from execution_results r join executions x on x.id=r.execution_id where r.test_case_id=s.id and r.status in ('passed','failed','error','timed_out') and x.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69' order by r.created_at desc limit 1) in ('failed','error','timed_out');
