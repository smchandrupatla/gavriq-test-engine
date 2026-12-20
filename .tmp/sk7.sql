set search_path=test_engine;
with r as (select er.test_case_id, er.status::text st, er.message, er.created_at, ex.worker_id, row_number() over (partition by er.test_case_id order by er.created_at desc) rn from execution_results er join executions ex on ex.id=er.execution_id where ex.environment_id=(select id from environments where key='sand-bench-local'))
select left(regexp_replace(coalesce(r.message,''),'[0-9]+','#','g'),110) msg, count(*) cases, min(r.created_at)::timestamp(0) first_at, max(r.created_at)::timestamp(0) last_at
from r join test_cases tc on tc.id=r.test_case_id where r.rn=1 and r.st='skipped' and tc.key like 'SB-E2E%' and tc.suspended_at is null and (select count(*) from r r2 where r2.test_case_id=r.test_case_id and r2.rn<=2 and r2.st='skipped')=2 group by 1 order by 2 desc;
select w.id, w.name, w.capabilities::text from workers w where w.last_heartbeat>now()-interval '5 minutes' and not (w.capabilities ? 'chromium' or w.capabilities ? 'playwright') limit 10;
select count(*) total_workers, count(*) filter (where capabilities ? 'chromium') chromium from workers where last_heartbeat>now()-interval '5 minutes';
