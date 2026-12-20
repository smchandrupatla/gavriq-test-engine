import type { FastifyInstance } from 'fastify';
import { query } from '../db/client.js';
import { reclaimQuietly } from '../execution-reaper.js';
import { REFUSAL_TEXT, refusals, sitMayOverlapSql } from '../allocation.js';
import { capacitySnapshot, setCapacity } from '../capacity.js';

export async function workerRoutes(app: FastifyInstance) {
  app.get('/api/v1/workers', async (_req, reply) => {
    // Stale heartbeat (> 60s) means offline regardless of last reported status —
    // otherwise dead registrations show "online" forever.
    const { rows } = await query(
      `SELECT *,
              CASE WHEN last_heartbeat IS NULL OR last_heartbeat < now() - interval '60 seconds'
                   THEN 'offline' ELSE status END AS status
       FROM workers ORDER BY name`
    );
    return reply.send({ data: rows });
  });

  // Why idle workers are idle: how many are free, how much is queued, and what the refusals of the last minute were.
  app.get('/api/v1/workers/allocation', async (_req, reply) => {
    const { rows } = await query(
      `SELECT
         (SELECT count(*)::int FROM workers w WHERE w.last_heartbeat > now() - interval '60 seconds'
            AND NOT EXISTS (SELECT 1 FROM executions e WHERE e.worker_id = w.id AND e.status IN ('running','preparing'))) AS idle,
         (SELECT count(*)::int FROM executions WHERE status = 'queued') AS queued`
    );
    const row = rows[0];
    const capacity = capacitySnapshot();
    const waiting = refusals.snapshot();
    const top = (Object.entries(waiting) as [keyof typeof REFUSAL_TEXT, number][]).sort((a, b) => b[1] - a[1])[0];
    // SIT executions run one at a time on an environment. When one is running and others wait, say so with who holds the slot:
    // the queue is not stuck and the idle workers are not broken, they wait for that one to finish.
    const { rows: sit } = await query(
      `SELECT COALESCE(r.metadata->>'requested_by', r.trigger_source, '?') AS holder,
              (SELECT count(*)::int FROM executions q WHERE q.status = 'queued' AND q.environment_id = r.environment_id
                AND EXISTS (SELECT 1 FROM test_cases tc WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%'))) AS waiting
         FROM executions r WHERE r.status IN ('running','preparing') AND r.metadata->>'serial_group' = 'sit' AND NOT ${sitMayOverlapSql('r')}
         ORDER BY waiting DESC LIMIT 1`
    );
    const sitWait = sit[0] && Number(sit[0].waiting) > 0 ? sit[0] : null;
    const summary = row!.queued > 0 && row!.idle > 0 && sitWait
      ? `${row!.idle} idle — ${sitWait.waiting} queued SIT part(s) wait for the one SIT run on the environment to finish (started by ${sitWait.holder}); SIT runs one at a time because its sign-ins end each other's sessions`
      : row!.queued > 0 && row!.idle > 0 && top && top[0] === 'capacity' && top[1] > 0
        ? `${row!.idle} idle on purpose — ${row!.queued} queued; the machine is carrying ${capacity.used} of the ${capacity.budget} units of work it can (${capacity.by_class.light} light, ${capacity.by_class.medium} medium, ${capacity.by_class.heavy} heavy running), so heavier work waits while lighter work still starts`
      : row!.queued > 0 && row!.idle > 0 && top && top[1] > 0
        ? `${row!.idle} idle — ${row!.queued} queued, ${REFUSAL_TEXT[top[0]]}`
        : null;
    return reply.send({ data: { idle: row!.idle, queued: row!.queued, waiting, summary, capacity } });
  });

  // The capacity governor (capacity.ts): the budget in weight units, what is using it, and why it last changed. PUT changes enabled/min/max until the engine restarts; a set budget is a new starting point the governor keeps adjusting.
  app.get('/api/v1/capacity', async (_req, reply) => reply.send({ data: capacitySnapshot() }));
  app.put<{ Body: { enabled?: unknown; budget?: unknown; min?: unknown; max?: unknown; soft_run_cap?: unknown } }>('/api/v1/capacity', async (req, reply) => {
    const b = req.body || {};
    const num = (v: unknown) => (v === undefined ? undefined : Number(v));
    for (const [k, v] of Object.entries({ budget: num(b.budget), min: num(b.min), max: num(b.max) })) {
      if (v !== undefined && (!Number.isFinite(v) || v < 1 || v > 1000)) return reply.status(400).send({ error: `${k} must be a number from 1 to 1000` });
    }
    if ((b.enabled !== undefined && typeof b.enabled !== 'boolean') || (b.soft_run_cap !== undefined && typeof b.soft_run_cap !== 'boolean')) return reply.status(400).send({ error: 'enabled and soft_run_cap must be true or false' });
    setCapacity({ enabled: b.enabled as boolean | undefined, softRunCap: b.soft_run_cap as boolean | undefined, budget: num(b.budget), min: num(b.min), max: num(b.max) });
    return reply.send({ data: capacitySnapshot() });
  });

  app.post<{ Body: Record<string, unknown> }>('/api/v1/workers/register', async (req, reply) => {
    const b = req.body || {};
    if (!b.id || !b.name) return reply.status(400).send({ error: 'id and name required' });
    const { rows } = await query(
      `INSERT INTO workers (id, name, capabilities, labels, last_heartbeat, status, max_concurrency, metadata)
       VALUES ($1,$2,COALESCE($3,'[]'::jsonb),COALESCE($4,'{}'::jsonb),now(),'online',COALESCE($5,4),COALESCE($6,'{}'::jsonb))
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         capabilities = EXCLUDED.capabilities,
         labels = EXCLUDED.labels,
         last_heartbeat = now(),
         status = 'online',
         max_concurrency = EXCLUDED.max_concurrency,
         metadata = EXCLUDED.metadata
       RETURNING *`,
      [
        b.id, b.name, JSON.stringify(b.capabilities ?? []),
        JSON.stringify(b.labels ?? {}), b.max_concurrency ?? null,
        JSON.stringify(b.metadata ?? {}),
      ]
    );
    // A worker registers once, as it starts, and holds no jobs yet: whatever is still assigned to its id was lost with
    // the previous process (KAN-2458), so it goes back to the queue now instead of waiting for the lease.
    await reclaimQuietly({ query }, { restartedWorkerId: String(b.id) });
    await query('UPDATE workers SET current_load = 0 WHERE id = $1', [b.id]);
    return reply.status(201).send({ data: rows[0] });
  });

  app.post<{ Params: { id: string } }>('/api/v1/workers/:id/heartbeat', async (req, reply) => {
    const { rows } = await query(
      `UPDATE workers SET last_heartbeat = now(),
         current_load = (SELECT count(*)::int FROM executions e
                         WHERE e.worker_id = workers.id AND e.status IN ('preparing','running')),
         status = CASE
           WHEN status = 'draining' THEN status
           WHEN EXISTS (SELECT 1 FROM executions e WHERE e.worker_id = workers.id AND e.status IN ('preparing','running')) THEN 'busy'
           ELSE 'online'
         END
       WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) return reply.status(404).send({ error: 'Worker not found' });
    return reply.send({ data: rows[0] });
  });

  app.post<{ Params: { id: string } }>('/api/v1/workers/:id/drain', async (req, reply) => {
    const { rows } = await query(
      `UPDATE workers SET status = 'draining' WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) return reply.status(404).send({ error: 'Worker not found' });
    return reply.send({ data: rows[0] });
  });
}
