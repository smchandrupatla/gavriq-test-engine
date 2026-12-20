const { edit } = require('./edit.cjs');
edit('apps/api/src/routes/executions.ts', [
["import { AGED_OVERSHOOT, admits,", "import { AGED_AFTER_MS, AGED_OVERSHOOT, admits,"],
[`          await client.query("SELECT pg_advisory_xact_lock(hashtext('capacity'))");
          const { rows: u }`,
`          // Claims that waited here queued up (18 at a time, for half a minute) and each held its own worker's row, so that worker could not
          // even send its heartbeat. A claim that finds another one deciding steps aside; the worker asks again on its next poll.
          const { rows: got } = await client.query("SELECT pg_try_advisory_xact_lock(hashtext('capacity')) AS ok");
          if (!got[0]?.ok) return null;
          const { rows: u }`],
[`          if (capUsed >= cap.budget * AGED_OVERSHOOT) { refusals.record('capacity'); return null; }
        }`,
`          if (capUsed >= cap.budget * AGED_OVERSHOOT) { refusals.record('capacity'); return null; }
          // Full: only an execution that has waited long may still start (within the overshoot), so without one the shortlist is not worth building.
          if (capUsed >= cap.budget) {
            const { rows: aged } = await client.query(\`SELECT 1 FROM executions WHERE status = 'queued' AND created_at < now() - make_interval(secs => $1::double precision) LIMIT 1\`, [AGED_AFTER_MS / 1000]);
            if (!aged.length) { refusals.record('capacity'); return null; }
          }
        }`],
]);
edit('tests/capacity.test.ts', [
["assert.match(src, /pg_advisory_xact_lock\\(hashtext\\('capacity'\\)\\)/);",
 "assert.match(src, /pg_try_advisory_xact_lock\\(hashtext\\('capacity'\\)\\)/, \"a claim that finds another deciding steps aside instead of queueing on the lock\");\n  assert.match(src, /capUsed >= cap\\.budget\\) \\{[\\s\\S]{0,300}created_at < now\\(\\)/, \"when full, only a long-waiting execution justifies building the shortlist\");"],
]);
console.log('ok');
