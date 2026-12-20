select sk, passes>=0 as x, count(*) from (select key, passes, method, sk from (
      select c.key, coalesce(p.passes, 0) passes, coalesce(c.execution_method, '') method, (p.test_case_id is null or p.latest_any = 'skipped') sk,
             row_number() over (partition by substring(c.key from '^[^-]+-[^-]+'), (p.test_case_id is null or p.latest_any = 'skipped'), coalesce(p.passes, 0) order by c.key) rn
      from test_engine.test_cases c left join (
        select r.test_case_id, count(*) filter (where r.status = 'passed') passes,
               (array_agg(r.status::text order by r.created_at desc) filter (where r.status in ('passed','failed','error','timed_out')))[1] latest,
               (array_agg(r.status::text order by r.created_at desc))[1] latest_any
        from test_engine.execution_results r join test_engine.executions e on e.id = r.execution_id join test_engine.environments v on v.id = e.environment_id
        where v.key = 'sand-bench-local' and r.status in ('passed','failed','error','timed_out','skipped') group by r.test_case_id) p on p.test_case_id = c.id
      where c.lifecycle = 'active' and c.suspended_at is null and c.false_positive_at is null
        and c.application_id = (select id from test_engine.applications where key = 'sand-bench')
        and (p.test_case_id is null or (p.latest = 'passed' and p.passes < 10) or p.latest_any = 'skipped')) q
    order by sk desc, passes, rn, key) z group by 1,2 order by 1;
select sk, case when passes<5 then '<5' when passes<10 then '5-9' end b, count(*) from (select key, passes, method, sk from (
      select c.key, coalesce(p.passes, 0) passes, coalesce(c.execution_method, '') method, (p.test_case_id is null or p.latest_any = 'skipped') sk,
             row_number() over (partition by substring(c.key from '^[^-]+-[^-]+'), (p.test_case_id is null or p.latest_any = 'skipped'), coalesce(p.passes, 0) order by c.key) rn
      from test_engine.test_cases c left join (
        select r.test_case_id, count(*) filter (where r.status = 'passed') passes,
               (array_agg(r.status::text order by r.created_at desc) filter (where r.status in ('passed','failed','error','timed_out')))[1] latest,
               (array_agg(r.status::text order by r.created_at desc))[1] latest_any
        from test_engine.execution_results r join test_engine.executions e on e.id = r.execution_id join test_engine.environments v on v.id = e.environment_id
        where v.key = 'sand-bench-local' and r.status in ('passed','failed','error','timed_out','skipped') group by r.test_case_id) p on p.test_case_id = c.id
      where c.lifecycle = 'active' and c.suspended_at is null and c.false_positive_at is null
        and c.application_id = (select id from test_engine.applications where key = 'sand-bench')
        and (p.test_case_id is null or (p.latest = 'passed' and p.passes < 10) or p.latest_any = 'skipped')) q
    order by sk desc, passes, rn, key) z group by 1,2 order by 1,2;