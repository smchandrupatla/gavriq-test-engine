set search_path=test_engine;
create temp table lt as
select c.id, c.key, (select r.status::text from execution_results r join executions x on x.id=r.execution_id where r.test_case_id=c.id and x.environment_id='a0c08833-0cfe-43dd-b0d3-6a4855415f69' order by r.created_at desc limit 1) latest_any
from test_cases c join applications a on a.id=c.application_id and a.name='Sand Bench' where c.lifecycle='active';
select coalesce(latest_any,'(no result)') latest, count(*) from lt group by 1 order by 2 desc;
select split_part(key,'-',1)||'-'||split_part(key,'-',2) fam, count(*) from lt where latest_any in ('skipped','blocked','cancelled','queued','running','preparing') group by 1 order by 2 desc limit 8;
