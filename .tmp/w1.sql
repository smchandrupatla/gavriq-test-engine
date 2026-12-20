set search_path=test_engine;
select w.id, w.name, (select count(*) from executions e where e.worker_id=w.id and e.status in ('running','preparing')) busy from workers w where w.last_heartbeat > now()-interval '2 minutes' order by w.name limit 8;
