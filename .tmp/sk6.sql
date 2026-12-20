set search_path=test_engine;
with r as (select er.test_case_id, er.status::text st, er.created_at, row_number() over (partition by er.test_case_id order by er.created_at desc) rn from execution_results er join executions ex on ex.id=er.execution_id where ex.environment_id=(select id from environments where key='sand-bench-local')),
latest as (select test_case_id from r where rn=1 and st in ('skipped','blocked'))
select substring(tc.key from '^[A-Za-z]+-[0-9A-Za-z]+') fam, count(*) cases_latest_skipped,
  count(*) filter (where (select count(*) from r r2 where r2.test_case_id=l.test_case_id and r2.rn<=2 and r2.st='skipped')=2) skipped_twice_in_row,
  count(*) filter (where exists (select 1 from r r3 where r3.test_case_id=l.test_case_id and r3.st='passed')) ever_passed
from latest l join test_cases tc on tc.id=l.test_case_id join applications a on a.id=tc.application_id and a.key='sand-bench' where tc.suspended_at is null
group by 1 order by 2 desc limit 30;
