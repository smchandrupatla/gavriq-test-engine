/**
 * The auto-fix loop against a real database, tick by tick. A worker that owns a failing case takes no other work, so a
 * loop that never ends keeps a worker out of service for good.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpwFixture } from './helpers/gpw-fixture.js';
import { engine, NEEDS_DB } from './helpers/engine-db.js';

test('the auto-fix loop gives its worker back', NEEDS_DB, async (t) => {
  gpwFixture(t);
  const e = await engine(t);
  const loops = await import('../apps/api/src/run-fix-loop.js');
  const { fire } = await import('../apps/api/src/schedule/service.js');
  // A catalogue case of the engine: only a case with a source in the catalogue gets an owner and a fix proposal.
  const KEY = 'TE-API-AGENT-CONTEXT';
  const env = await e.environment('engine-env');
  const kase = await e.testCase('engine-app', KEY);
  await e.worker('w1'); await e.worker('w2');
  const loop = async (id: string) => (await e.query(`SELECT * FROM run_fix_loops WHERE run_id = $1`, [id])).rows[0] as any;

  /** Finish whatever run the loop is watching, with this verdict, on worker w1. */
  const finish = async (runGroup: string, status: 'passed' | 'failed') => {
    const { rows } = await e.query(`UPDATE executions SET status = $2::execution_status, worker_id = 'w1', started_at = now(), finished_at = now()
      WHERE metadata->>'run_group' = $1 AND status = 'queued' RETURNING id`, [runGroup, status]);
    assert.ok(rows.length, `a run is queued for ${runGroup}`);
    for (const r of rows) await e.query(`INSERT INTO execution_results (execution_id, test_case_id, status, finished_at) VALUES ($1, $2, $3::execution_status, now())`, [r.id, kase, status]);
  };
  const start = async (id: string) => {
    await e.queue(env, [kase], { run_group: id, application_key: 'engine-app' });
    await loops.startFixLoop({ run_id: id, application_key: 'engine-app', environment_key: 'engine-env', case_keys: [KEY], max_attempts: 5 });
  };

  await t.test('three passes in a row end the loop and free the worker', async () => {
    await e.query(`UPDATE settings SET fixer_agent_mode = 'off'`);
    await start('run-a');
    await finish('run-a', 'failed');
    await loops.fixLoopTick();
    assert.equal((await e.query(`SELECT 1 FROM case_owners WHERE worker_id = 'w1' AND state = 'fixing'`)).rows.length, 1);
    for (let pass = 1; pass <= 3; pass++) {
      const l = await loop('run-a');
      assert.equal(l.state, 'running', `still proving before pass ${pass}`);
      await finish(l.current_run_id, 'passed');
      await loops.fixLoopTick();
    }
    const done = await loop('run-a');
    assert.equal(done.state, 'converged', done.reason);
    assert.equal((await e.query(`SELECT 1 FROM case_owners WHERE state IN ('fixing','proving')`)).rows.length, 0);
  });

  await t.test('a patch nobody comes to write is given up on, with the reason, and the worker is freed', async () => {
    await e.query(`UPDATE settings SET fixer_agent_mode = 'auto'`);
    await start('run-b');
    await finish('run-b', 'failed');
    await loops.fixLoopTick();
    assert.equal((await loop('run-b')).phase, 'awaiting_patch');
    await loops.fixLoopTick();
    assert.equal((await loop('run-b')).phase, 'awaiting_patch', 'a fixer has some minutes to come');
    await e.query(`UPDATE fix_proposals SET created_at = now() - interval '11 minutes' WHERE run_id = 'run-b'`);
    await loops.fixLoopTick();
    const l = await loop('run-b');
    assert.equal(l.state, 'parked');
    assert.match(l.reason, /no fixer agent/i);
    assert.equal((await e.query(`SELECT 1 FROM case_owners WHERE state IN ('fixing','proving')`)).rows.length, 0);
    assert.equal((await e.query(`SELECT status FROM fix_proposals WHERE run_id = 'run-b'`)).rows[0]!.status, 'failed');
  });

  await t.test('after a redeploy the loop follows the run that the deploy queued', async () => {
    await start('run-c');
    const envId = await e.idOf('environments', 'engine-env');
    const dep = (await e.query(`INSERT INTO deployments (application, environment_id, mode, status) VALUES ('engine-app', $1, 'deploy_and_run', 'deploying') RETURNING id`, [envId])).rows[0]!.id;
    await e.query(`UPDATE run_fix_loops SET current_run_id = 'deploy:' || $1::text, phase = 'redeploying' WHERE run_id = 'run-c'`, [dep]);
    await loops.fixLoopTick();
    assert.equal((await loop('run-c')).state, 'running', 'waits while the deploy runs');
    await e.query(`UPDATE deployments SET status = 'succeeded', run_id = 'after-deploy' WHERE id = $1`, [dep]);
    await e.queue(env, [kase], { run_group: 'after-deploy', application_key: 'engine-app' });
    await loops.fixLoopTick();
    const l = await loop('run-c');
    assert.equal(l.current_run_id, 'after-deploy');
    assert.equal(l.attempt, 2);
    assert.equal(l.state, 'running');
    await loops.stopFixLoop('run-c');
  });

  await t.test('a schedule over several applications queues one run for each, on its own environment', async () => {
    await e.query(`DELETE FROM executions`);
    await e.environment('second-local', ['second-app']);
    const second = await e.testCase('second-app', 'SECOND-1');
    await e.query(`UPDATE environments SET config = '{"applications":["engine-app"]}' WHERE key = 'engine-env'`);
    const out = await fire({ query: e.query } as any, { target: { scope: 'cases', case_ids: [kase, second] } as any, trigger: 'manual', requested_by: 'test' });
    assert.equal(out.case_count, 2);
    const { rows } = await e.query(`SELECT x.test_case_ids, x.metadata->>'application_key' AS app, env.key AS env FROM executions x JOIN environments env ON env.id = x.environment_id ORDER BY 2`);
    assert.deepEqual(rows.map((r: any) => [r.app, r.env, r.test_case_ids.length]), [['engine-app', 'engine-env', 1], ['second-app', 'second-local', 1]]);
  });
});
