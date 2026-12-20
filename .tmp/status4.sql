set search_path=test_engine;
create temp table sc as
select c.id, c.key, (c.key like 'SIT-%') as sit,
  coalesce(s.runs,0) runs, coalesce(s.passes,0) passes, s.latest, coalesce(s.last10_pass,false) last10
from test_cases c join applications a on a.id=c.application_id and a.name='Sand Bench'
left join lateral (
  select count(*) runs, count(*) filter (where status='passed') passes,
    (array_agg(status order by r.created_at desc))[1]::text latest,
    (count(*) >= 10 and bool_and(status='passed') filter (where rn<=10) ) last10_pass
  from (select r.status, r.created_at, row_number() over (order by r.created_at desc) rn
        from execution_results r join executions x on x.id=r.execution_id
        where r.test_case_id=c.id and x.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69'
          and r.status in ('passed','failed','error','timed_out')) r
) s on true
where c.lifecycle='active';
select 'active cases' k, count(*) from sc
union all select 'never run', count(*) from sc where runs=0
union all select 'latest passed', count(*) from sc where latest='passed'
union all select 'latest failing', count(*) from sc where latest in ('failed','error','timed_out')
union all select '  of which SIT', count(*) from sc where latest in ('failed','error','timed_out') and sit
union all select '  of which non-SIT', count(*) from sc where latest in ('failed','error','timed_out') and not sit
union all select 'never run: SIT', count(*) from sc where runs=0 and sit
union all select 'passes >= 10 (total)', count(*) from sc where passes>=10
union all select 'last 10 runs all passed', count(*) from sc where last10
union all select 'passes 0 (ran, never passed)', count(*) from sc where runs>0 and passes=0
union all select 'passes 1-4', count(*) from sc where passes between 1 and 4
union all select 'passes < 5 incl never run', count(*) from sc where passes<5
union all select 'passes 5-9', count(*) from sc where passes between 5 and 9
union all select 'passes < 5, latest passed', count(*) from sc where passes<5 and latest='passed'
union all select 'passes < 5: SIT', count(*) from sc where passes<5 and sit
union all select 'passes < 5: non-SIT', count(*) from sc where passes<5 and not sit;
select 'passes histogram' , width_bucket(passes,array[1,2,3,4,5,10,20]) b, count(*) from sc group by 2 order by 2;
select 'runs still needed for 10 passes each (cases currently passing)', coalesce(sum(10-passes),0) from sc where latest='passed' and passes<10;
select 'of which for 5 passes', coalesce(sum(5-passes),0) from sc where latest='passed' and passes<5;
select 'results per hour, busiest hour last 24h', max(n) from (select date_trunc('hour',created_at) h, count(*) n from execution_results where created_at > now()-interval '24 hours' group by 1) q;
