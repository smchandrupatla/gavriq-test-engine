/**
 * A throwaway engine for tests that need the real claim SQL: the named routes on Fastify, over a schema of its own in the
 * PostgreSQL named by GPW_TEST_DATABASE_URL, dropped afterwards. Tests that use it skip when the variable is not set.
 */
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import type { TestContext } from 'node:test';

export const NEEDS_DB = { skip: !process.env.GPW_TEST_DATABASE_URL };

export async function engine(t: TestContext) {
  process.env.DATABASE_URL = process.env.GPW_TEST_DATABASE_URL;
  process.env.PG_SCHEMA = 'gpw_test_' + randomUUID().replaceAll('-', '');
  const { pool, query, migrate, PG_SCHEMA } = await import('../../apps/api/src/db/client.js');
  const app: FastifyInstance = Fastify();
  t.after(async () => {
    await app.close();
    if (/^gpw_test_[a-f0-9]{32}$/.test(PG_SCHEMA)) await query(`DROP SCHEMA "${PG_SCHEMA}" CASCADE`);
    await pool.end();
  });
  await migrate();
  await app.register((await import('../../apps/api/src/routes/executions.js')).executionRoutes);
  await app.register((await import('../../apps/api/src/routes/workers.js')).workerRoutes);
  await app.register((await import('../../apps/api/src/routes/trigger.js')).triggerRoutes);

  const call = async (method: 'GET' | 'POST' | 'PATCH', path: string, body?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url: '/api/v1/' + path, payload: body, headers });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const environment = async (key: string, applications?: string[]) => (await query<{ id: string }>(
    `INSERT INTO environments (key, name, base_url, config, status) VALUES ($1, $1, 'http://' || $1, $2::jsonb, 'active') RETURNING id`,
    [key, JSON.stringify(applications ? { applications } : {})])).rows[0]!.id;
  const testCase = async (application: string, key: string, method = 'http') => {
    await query(`INSERT INTO applications (key, name) VALUES ($1, $1) ON CONFLICT (key) DO NOTHING`, [application]);
    return (await query<{ id: string }>(
      `INSERT INTO test_cases (key, name, application_id, execution_method, automation_status, lifecycle)
       SELECT $2, $2, id, $3, 'automated', 'active' FROM applications WHERE key = $1 RETURNING id`, [application, key, method])).rows[0]!.id;
  };
  const queue = async (environmentId: string | null, caseIds: string[], metadata: object = {}, source = 'manual') => (await query<{ id: string }>(
    `INSERT INTO executions (key, test_case_ids, environment_id, status, trigger_source, metadata)
     VALUES ('exec-' || gen_random_uuid(), $1::uuid[], $2, 'queued', $3, $4::jsonb) RETURNING id`,
    [caseIds, environmentId, source, JSON.stringify(metadata)])).rows[0]!.id;
  const ALL = ['http', 'rest', 'api', 'performance', 'sit', 'playwright', 'selenium', 'e2e', 'gpw.context'];
  const worker = async (id: string, capabilities = ALL) => call('POST', 'workers/register', { id, name: id, capabilities });
  const claim = async (id: string, extra: object = {}) => (await call('POST', 'executions/claim', { worker_id: id, capabilities: ALL, ...extra })).body?.data ?? null;
  const row = async (id: string) => (await query(`SELECT * FROM executions WHERE id = $1`, [id])).rows[0] as any;
  const idOf = async (table: 'environments' | 'test_cases', key: string) => (await query<{ id: string }>(`SELECT id FROM ${table} WHERE key = $1`, [key])).rows[0]!.id;
  return { app, query, idOf, call, environment, testCase, queue, worker, claim, row };
}
