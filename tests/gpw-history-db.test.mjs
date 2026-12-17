import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sql,historySQL,prepare} from '../scripts/gpw-stability.mjs';

// PostgreSQL integration check. Session-private fixtures, no real executions submitted.
test('reconcile distinct runs, incomplete verdicts, revisions and environment isolation',
  {skip:process.env.GPW_CHECK_LOCAL_DB!=='1'},()=>{
    const fixture=`
    BEGIN;
    CREATE TEMP TABLE applications AS SELECT 1 AS id,'sand-bench' AS key;
    CREATE TEMP TABLE environments AS SELECT 1 AS id,'sand-bench-local' AS key;
    CREATE TEMP TABLE test_cases AS SELECT i AS id,'case-'||i AS key,1 AS version,
      '2026-01-01'::timestamptz AS updated_at,'' AS script,'http' AS execution_method,1 AS application_id,
      'active' AS lifecycle,'automated' AS automation_status,NULL::timestamptz AS suspended_at,NULL::timestamptz AS false_positive_at
      FROM generate_series(1,7) i;
    CREATE TEMP TABLE executions AS SELECT i AS id,ARRAY[1,2,3,4,5,6,7,7] AS test_case_ids,
      '2026-01-01'::timestamptz+i*interval '1 hour' AS started_at,
      '2026-01-01'::timestamptz+i*interval '1 hour'+interval '1 min' AS finished_at,
      'passed' AS status,'test-worker-'||i AS worker_id,jsonb_build_object('run_group','run-'||i) AS metadata,
      CASE WHEN i=11 THEN 2 ELSE 1 END AS environment_id FROM generate_series(1,11) i;
    CREATE TEMP TABLE execution_results AS SELECT i*10+j AS id,i AS execution_id,j AS test_case_id,
      CASE WHEN (j=2 AND i=8) OR i=11 THEN 'failed' ELSE 'passed' END AS status,
      CASE WHEN j=3 AND i=10 THEN NULL WHEN j=4 AND i=10 THEN 'fail' ELSE 'pass' END AS verdict,
      NULL::text AS message, '{}'::jsonb AS metrics FROM generate_series(1,11) i,generate_series(1,7) j
      WHERE NOT(j=5 AND i=10);
    UPDATE pg_temp.test_cases SET updated_at='2026-01-01 08:30+00' WHERE id=6;
    `;
    const rows=prepare(sql(fixture+historySQL+'; ROLLBACK'),{});
    const byKey=Object.fromEntries(rows.map(r=>[r.key,r.streak]));
    assert.deepEqual(byKey,{'case-1':10,'case-2':2,'case-3':0,'case-4':0,'case-5':0,'case-6':2,'case-7':10});
    assert.equal(new Set(rows.find(r=>r.key==='case-7').ids).size,10);
  });
