/**
 * Proves run retention keeps enough of each case's history to judge whether it is stable.
 *
 * A case is stable when each of its last 10 results passed (apps/api/src/dashboard/stability.ts). Retention used to
 * keep only a case's two most recent runs, so the hourly sweep deleted the history before ten could build up.
 * Needs a Postgres that is safe to write to, so it runs only when TEST_DATABASE_URL is set; the schema goes into a
 * fresh, uniquely named schema that is dropped at the end (see tests/test-case-view-suspension.test.ts for the
 * throwaway container).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = `te_retention_${process.pid}_${Date.now().toString(36)}`;
if (DB_URL) {
  // Must be set before the db client module is first imported, so both modules are imported dynamically below.
  process.env.DATABASE_URL = DB_URL;
  process.env.PG_SCHEMA = SCHEMA;
}

describe('run retention keeps the last ten results of every case', { skip: DB_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
  let db: typeof import('../apps/api/src/db/client.ts');
  let retention: typeof import('../apps/api/src/run-retention.ts');
  let appId = '';
  let envId = '';
  let seq = 0;

  const one = async (sql: string, params: unknown[] = []): Promise<any> => (await db.query(sql, params)).rows[0];
  const newCase = async (key: string) =>
    (await one(`INSERT INTO test_cases (key, name, application_id) VALUES ($1, $1, $2) RETURNING id`, [key, appId])).id as string;
  /** One finished run of one case, `age` minutes old. Higher age is older. */
  const run = async (caseId: string, status: string, age: number, environment = envId) => {
    const key = `EX-${++seq}`;
    const exec = (await one(
      `INSERT INTO executions (key, environment_id, test_case_ids, status, created_at, finished_at)
       VALUES ($1, $2, ARRAY[$3]::uuid[], 'passed', now() - make_interval(mins => $4), now() - make_interval(mins => $4)) RETURNING id`,
      [key, environment, caseId, age]
    )).id as string;
    await db.query(
      `INSERT INTO execution_results (execution_id, test_case_id, status, created_at) VALUES ($1, $2, $3::execution_status, now() - make_interval(mins => $4))`,
      [exec, caseId, status, age]
    );
  };
  const counts = async (caseId: string): Promise<Record<string, number>> =>
    (await db.query(`SELECT status::text AS status, count(*)::int AS n FROM execution_results WHERE test_case_id = $1 GROUP BY status`, [caseId])).rows
      .reduce((m: Record<string, number>, r: any) => ({ ...m, [r.status]: r.n }), {} as Record<string, number>);

  before(async () => {
    db = await import('../apps/api/src/db/client.ts');
    retention = await import('../apps/api/src/run-retention.ts');
    await db.migrate();
    appId = (await one(`INSERT INTO applications (key, name) VALUES ('app', 'App') RETURNING id`)).id;
    envId = (await one(`INSERT INTO environments (key, name) VALUES ('local', 'Local') RETURNING id`)).id;
  });
  after(async () => {
    if (!db) return;
    await db.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    await db.pool.end();
  });

  it('keeps ten results and removes the older ones', async () => {
    const id = await newCase('TC-MANY');
    for (let age = 1; age <= 13; age++) await run(id, 'passed', age);
    await retention.prunePerTypeRetention();
    assert.deepEqual(await counts(id), { passed: 10 });
  });

  it('does not let skipped runs use up the ten places', async () => {
    const id = await newCase('TC-SKIPS');
    for (let age = 1; age <= 5; age++) await run(id, 'skipped', age);
    for (let age = 6; age <= 16; age++) await run(id, 'failed', age);
    await retention.prunePerTypeRetention();
    assert.equal((await counts(id)).failed, 10);
  });

  it('counts each environment on its own', async () => {
    const other = (await one(`INSERT INTO environments (key, name) VALUES ('hosted', 'Hosted') RETURNING id`)).id as string;
    const id = await newCase('TC-TWO-ENVS');
    for (let age = 1; age <= 10; age++) await run(id, 'passed', age, other);
    for (let age = 11; age <= 20; age++) await run(id, 'passed', age);
    await retention.prunePerTypeRetention();
    assert.deepEqual(await counts(id), { passed: 20 });
  });
});
