set search_path=test_engine;
-- peak parallelism: results overlapping in time (a worker runs one case at a time)
with ev as (
  select started_at t, 1 d from execution_results where started_at is not null and finished_at is not null and finished_at > started_at and started_at > now()-interval '24 hours'
  union all select finished_at, -1 from execution_results where started_at is not null and finished_at is not null and finished_at > started_at and started_at > now()-interval '24 hours'),
run as (select t, sum(d) over (order by t, d) c from ev)
select 'peak cases running at once, last 24h' k, max(c)::text v from run
union all select 'peak per hour (avg of busiest hour)', (select max(a)::text from (select date_trunc('hour',t) h, round(avg(c),1) a from run group by 1) q);
select 'distinct workers that ran work, last 24h', count(distinct worker_id)::text from executions where started_at > now()-interval '24 hours' and worker_id is not null;
select 'distinct workers ever', count(distinct worker_id)::text from executions where worker_id is not null;
select 'results recorded, last 24h', count(*)::text from execution_results where created_at > now()-interval '24 hours';
select 'results recorded, last 1h', count(*)::text from execution_results where created_at > now()-interval '1 hour';
-- fixes
select coalesce(rationale_inputs->>'source','(fix)') src, status, count(*), count(distinct case_key) cases from fix_proposals group by 1,2 order by 1,2;
