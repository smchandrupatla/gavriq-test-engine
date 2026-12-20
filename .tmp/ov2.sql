set search_path=test_engine;
with latest as (select distinct on (er.test_case_id) er.test_case_id, er.status, er.classification, er.message from execution_results er join executions ex on ex.id=er.execution_id where ex.environment_id=(select id from environments where key='sand-bench-local') order by er.test_case_id, er.created_at desc)
select status, coalesce(classification::text,'(none)') cls, count(*) from latest where status in ('failed','error','timed_out') group by 1,2 order by 3 desc limit 20;
