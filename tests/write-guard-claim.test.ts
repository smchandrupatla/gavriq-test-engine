/**
 * A case that writes never runs on an environment that declares write_api: prohibited, whatever route queued it: the
 * claim refuses it (run-guards.ts claimWriteRefusal, routes/executions.ts claim). Two routes that do not check at queue
 * time are used here: a schedule firing (schedule/service.ts fire) and a defect rerun (defects/service.ts requestRerun).
 *
 * Needs a Postgres that is safe to write to (TEST_DATABASE_URL); the schema is applied into a fresh, uniquely named
 * schema and dropped at the end. Skipped without it. See tests/test-case-view-suspension.test.ts for a local recipe.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = `te_write_guard_${process.pid}_${Date.now().toString(36)}`;
if (DB_URL) {
  // Set before db/client.ts is first imported: every module that reaches it is imported dynamically below.
  process.env.DATABASE_URL = DB_URL;
  process.env.PG_SCHEMA = SCHEMA;
}

describe('write guard at claim time', { skip: !DB_URL && 'set TEST_DATABASE_URL to run' }, () => {
  let db: any;
  let app: any;
  let standing = '';
  let sandbox = '';
  const ids: Record<string, string> = {};
  const claim = async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/executions/claim', payload: { worker_id: 'write-guard-worker' } });
    return { status: res.statusCode as number, body: res.body ? JSON.parse(res.body) : {} };
  };
  const statusOf = async (id: string) => (await db.query(`SELECT status::text AS status, metadata FROM executions WHERE id = $1`, [id])).rows[0];

  before(async () => {
    db = await import('../apps/api/src/db/client.ts');
    await db.migrate();
    const Fastify = (await import('fastify')).default;
    const { executionRoutes } = await import('../apps/api/src/routes/executions.ts');
    app = Fastify();
    await app.register(executionRoutes);
    await app.ready();
    const appId = (await db.query(`INSERT INTO applications (key, name) VALUES ('write-guard-app', 'Write guard app') RETURNING id`)).rows[0].id;
    const env = async (key: string, writeApi: string) => (await db.query(
      `INSERT INTO environments (key, name, env_type, safety_policy) VALUES ($1, $1, 'development', $2::jsonb) RETURNING id`,
      [key, JSON.stringify({ functional_smoke: 'allowed', write_api: writeApi })])).rows[0].id;
    standing = await env('write-guard-standing', 'prohibited');
    sandbox = await env('write-guard-sandbox', 'allowed');
    for (const [n, method] of [['write', 'POST'], ['read', 'GET']] as const) {
      ids[n] = (await db.query(
        `INSERT INTO test_cases (key, name, application_id, execution_method, automation_status, lifecycle, steps)
         VALUES ($1, $1, $2, 'http', 'automated', 'active', $3::jsonb) RETURNING id`,
        [`WG-${n.toUpperCase()}`, appId, JSON.stringify([{ action: 'request', method: 'POST', url: '{{api}}/v1/auth/dev-login' }, { action: 'request', method, url: '{{api}}/v1/cases' }])])).rows[0].id;
    }
  });

  after(async () => {
    if (!db) return;
    await app?.close();
    await db.pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`).catch(() => undefined);
    await db.pool.end();
  });

  it('refuses at the claim a write case a schedule queued on a write-prohibited environment', async () => {
    const { fire } = await import('../apps/api/src/schedule/service.ts');
    const fired = await fire(db.pool, { target: { scope: 'cases', case_ids: [ids.write!] }, trigger: 'manual', requested_by: 'it', environment_id: standing });
    assert.equal(fired.outcome, 'queued');
    const claimed = await claim();
    assert.notEqual(claimed.body?.data?.id, fired.execution!.id, 'a worker was given the write case');
    const row = await statusOf(fired.execution!.id);
    assert.equal(row.status, 'blocked');
    assert.match(row.metadata.write_prohibited, /write-guard-standing prohibits writes.*WG-WRITE/);
  });

  it('refuses at the claim a write case a defect rerun queued on a write-prohibited environment', async () => {
    const { requestRerun } = await import('../apps/api/src/defects/service.ts');
    const report = (await db.query(`INSERT INTO defect_reports (key, status) VALUES ('DR-WG-1', 'with_pm') RETURNING id`)).rows[0].id;
    await db.query(
      `INSERT INTO defects (key, report_id, fingerprint, case_key, case_name, status, message, test_case_id)
       VALUES ('DEF-WG-1', $1, 'wg', 'WG-WRITE', 'WG-WRITE', 'fixed', 'expected 200', $2)`, [report, ids.write]);
    const { execution } = await requestRerun('DR-WG-1', 'it', undefined, standing);
    const claimed = await claim();
    assert.notEqual(claimed.body?.data?.id, execution.id, 'a worker was given the write case');
    const row = await statusOf(execution.id);
    assert.equal(row.status, 'blocked');
    assert.match(row.metadata.write_prohibited, /WG-WRITE/);
  });

  it('still hands out a read case there, and a write case where writes are allowed', async () => {
    const { fire } = await import('../apps/api/src/schedule/service.ts');
    for (const [caseId, env] of [[ids.read!, standing], [ids.write!, sandbox]] as const) {
      const fired = await fire(db.pool, { target: { scope: 'cases', case_ids: [caseId] }, trigger: 'manual', requested_by: 'it', environment_id: env });
      const claimed = await claim();
      assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
      assert.equal(claimed.body.data.id, fired.execution!.id);
      await app.inject({ method: 'POST', url: `/api/v1/executions/${claimed.body.data.id}/complete`, payload: { status: 'passed' } });
    }
  });
});
