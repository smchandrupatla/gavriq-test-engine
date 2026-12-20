set search_path=test_engine;
select er.id, jsonb_object_keys(er.metrics) k from execution_results er join test_cases tc on tc.id=er.test_case_id where tc.key like 'SIT-182_%PINS-HTTPS-WITH-STRICT%' order by er.created_at desc limit 20;
select e.evidence_type, e.storage_key, e.size_bytes, left(e.metadata::text,200) from evidence e where e.execution_result_id in (select er.id from execution_results er join test_cases tc on tc.id=er.test_case_id where tc.key like 'SIT-182_%PINS-HTTPS-WITH-STRICT%' and er.status='skipped' order by er.created_at desc limit 2);
