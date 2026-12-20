set search_path=test_engine;
select 'results' t, count(*) from execution_results union all select 'executions', count(*) from executions union all select 'results_24h', count(*) from execution_results where created_at>now()-interval '24 hours' union all select 'execs_24h', count(*) from executions where created_at>now()-interval '24 hours';
select enumlabel from pg_enum where enumtypid='failure_classification'::regtype order by enumsortorder;
