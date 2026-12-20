set search_path=test_engine;
select substring(tc.key from '^SIT-[0-9A-Za-z]+') fam, er.status::text, count(*), max(er.created_at)::timestamp(0) last_at
from execution_results er join test_cases tc on tc.id=er.test_case_id join executions ex on ex.id=er.execution_id
where tc.key ~ '^SIT-(187|192|237|224|226|178|182|129|73|72|74B)_' and ex.environment_id=(select id from environments where key='sand-bench-local')
group by 1,2 order by 1,2;
