const { edit } = require('./edit.cjs');
edit('apps/api/src/routes/executions.ts', [
[`             AND ($1::boolean OR NOT EXISTS (
               SELECT 1 FROM test_cases tc
                WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%')))
           ORDER BY \${PRIORITY_TIER_SQL('q')}`,
`             AND ($1::boolean OR NOT EXISTS (
               SELECT 1 FROM test_cases tc
                WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%')))
             -- Under the capacity governor only executions that fit what is left of the budget (or that have waited long enough to go a little over)
             -- are worth looking at; the rest used to be fetched and refused one by one, for every poll of every idle worker.
             AND (NOT $2::boolean
                  OR COALESCE((q.metadata->>'weight')::int, 1) <= $3::int
                  OR (q.created_at < now() - make_interval(secs => $5::double precision) AND COALESCE((q.metadata->>'weight')::int, 1) <= $4::int))
           ORDER BY \${PRIORITY_TIER_SQL('q')}`],
[`           LIMIT 60\`,
          [workerTakesSit]
        );`,
`           LIMIT 60\`,
          [workerTakesSit, cap.enabled && capUsed > 0, Math.max(0, cap.budget - capUsed), Math.max(0, Math.floor(cap.budget * AGED_OVERSHOOT - capUsed)), AGED_AFTER_MS / 1000]
        );`],
]);
edit('tests/capacity.test.ts', [
[`  assert.match(src, /refusals\\.record\\('capacity'\\)/);`,
`  assert.match(src, /refusals\\.record\\('capacity'\\)/);
  assert.match(src, /NOT \\$2::boolean\\s+OR COALESCE\\(\\(q\\.metadata->>'weight'\\)::int, 1\\) <= \\$3::int/, "the shortlist leaves out executions that cannot fit, so they are not fetched and refused one by one");`],
]);
console.log('ok');
