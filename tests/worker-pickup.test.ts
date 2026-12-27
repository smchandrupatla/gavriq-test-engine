/**
 * What a worker is given when it asks for work: any runnable case of any application, whichever application the engine
 * happens to know best. Each of these left real cases unrun before 2026-12-26 (docs/WORKER-PICKUP.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpwFixture } from './helpers/gpw-fixture.js';
import { engine, NEEDS_DB } from './helpers/engine-db.js';
import { notHeld } from '../apps/api/src/run-guards.js';

test('a worker picks up any runnable case of any application', NEEDS_DB, async (t) => {
  const fixture = gpwFixture(t); // one onboarded application, "gpw", with pinned rules
  const e = await engine(t);
  const clear = () => e.query(`DELETE FROM executions`);
  await e.worker('w1');
  await e.worker('w2');

  await t.test('an application with no rule documents on file still runs', async () => {
    const env = await e.environment('plain-env');
    const id = await e.queue(env, [await e.testCase('plain-app', 'PLAIN-1')]);
    const got = await e.claim('w1');
    assert.equal(got?.id, id);
    assert.deepEqual(got.gpw_context, { application: 'plain-app', unguided: true });
    assert.equal(got.metadata.application_key, 'plain-app');
    const status = (await e.call('GET', `executions/${id}/status`)).body.data;
    assert.equal(status.status, 'running');
    await clear();
  });

  await t.test('a GPW task still needs the rule documents', async () => {
    const env = await e.idOf('environments', 'plain-env');
    const id = await e.queue(env, [await e.idOf('test_cases', 'PLAIN-1')], {}, 'gpw-task');
    assert.equal(await e.claim('w1'), null);
    assert.equal((await e.row(id)).status, 'blocked');
    await clear();
  });

  await t.test('a changed rule document still stops the run until it is reviewed, and the console says so', async () => {
    const env = await e.environment('gpw-env');
    const kase = await e.testCase('gpw', 'GPW-1');
    fixture.write('rules.md', 'Changed');
    const id = await e.queue(env, [kase]);
    assert.equal(await e.claim('w1'), null);
    const row = await e.row(id);
    assert.equal(row.status, 'blocked');
    assert.match(row.metadata.gpw_blocked, /rules/);
    assert.match((await e.call('GET', 'workers/allocation')).body.data.summary, /rules.*gpw/);
    fixture.write('rules.md', '# Rules\nUse synthetic data.');
    await clear();
  });

  await t.test('editing application code does not stop its running cases; editing its rules does', async () => {
    const env = await e.idOf('environments', 'gpw-env');
    const id = await e.queue(env, [await e.idOf('test_cases', 'GPW-1')]);
    const got = await e.claim('w1');
    assert.equal(got?.id, id);
    fixture.write('orders.ts', 'export function verifyPayment() { return "fixed"; }');
    const ok = (await e.call('GET', `executions/${id}/status`)).body.data;
    assert.equal(ok.status, 'running');
    assert.equal(ok.revision, got.gpw_context.revision);
    fixture.write('rules.md', '# Rules\nUse synthetic data. And more.');
    assert.equal((await e.call('GET', `executions/${id}/status`)).body.data.status, 'blocked');
    fixture.write('rules.md', '# Rules\nUse synthetic data.');
    await clear();
  });

  await t.test('a worker that cannot sign in to one environment still takes work for the others', async () => {
    const bench = await e.environment('sand-bench-local'), other = await e.environment('other-env');
    const held = await e.queue(bench, [await e.testCase('bench-app', 'BENCH-1')]);
    const free = await e.queue(other, [await e.testCase('other-app', 'OTHER-1')]);
    const hold = { hold: { environments: ['sand-bench-local'], reason: 'the worker identity file is missing' } };
    assert.equal((await e.claim('w1', hold))?.id, free);
    assert.equal(await e.claim('w2', hold), null);
    assert.equal((await e.row(held)).status, 'queued');
    const summary = (await e.call('GET', 'workers/allocation')).body.data.summary;
    assert.match(summary, /sand-bench-local/);
    assert.match(summary, /identity file is missing/);
    assert.equal((await e.claim('w2'))?.id, held, 'once the sign-in works it takes the held work too');
    await clear();
  });

  await t.test('a browser case waits for a worker that has a browser when one is online', async () => {
    const env = await e.idOf('environments', 'other-env');
    const id = await e.queue(env, [await e.testCase('other-app', 'OTHER-UI', 'playwright')]);
    assert.equal(await e.claim('w1', { capabilities: ['http', 'gpw.context'] }), null);
    assert.equal((await e.claim('w2'))?.id, id);
    await clear();
    // Nobody online has one: the worker takes it and records why it could not run, as before.
    await e.query(`UPDATE workers SET capabilities = '["http","gpw.context"]'`);
    const again = await e.queue(env, [await e.idOf('test_cases', 'OTHER-UI')]);
    assert.equal((await e.claim('w1', { capabilities: ['http', 'gpw.context'] }))?.id, again);
    await clear();
    await e.worker('w1'); await e.worker('w2');
  });

  await t.test('a run holding cases that two workers are fixing can be taken by another worker', async () => {
    await e.worker('w3');
    const env = await e.idOf('environments', 'other-env');
    const a = await e.testCase('other-app', 'OWNED-A'), b = await e.testCase('other-app', 'OWNED-B');
    await e.query(`INSERT INTO run_fix_loops (run_id, application_key, environment_key, max_attempts, attempt, state, phase, current_run_id, case_keys)
                   VALUES ('loop-1', 'other-app', 'other-env', 2, 1, 'running', 'rerunning', 'x', '{OWNED-A,OWNED-B}')`);
    await e.query(`INSERT INTO case_owners (loop_run_id, case_key, worker_id) VALUES ('loop-1', 'OWNED-A', 'w1'), ('loop-1', 'OWNED-B', 'w2')`);
    const everything = await e.queue(env, [a, b], {}, 'run-all');
    assert.equal((await e.claim('w3'))?.id, everything);
    // The loop's own rerun of one case still goes to its owner only.
    const rerun = await e.queue(env, [a], {}, 'auto-fix-loop');
    assert.equal(await e.claim('w3'), null);
    assert.equal((await e.claim('w1'))?.id, rerun);
    await e.query(`DELETE FROM run_fix_loops`); await e.query(`DELETE FROM case_owners`);
    await clear();
  });

  await t.test('a run is refused, with the reason, when its environment is unknown or belongs to another application', async () => {
    const kase = await e.idOf('test_cases', 'OTHER-1');
    const unknown = await e.call('POST', 'executions', { test_case_ids: [kase], environment_id: 'no-such-env' });
    assert.equal(unknown.status, 400);
    assert.match(unknown.body.error, /no-such-env/);
    await e.environment('bench-only', ['bench-app']);
    const wrong = await e.call('POST', 'executions', { test_case_ids: [kase], environment_id: 'bench-only' });
    assert.equal(wrong.status, 409);
    assert.match(wrong.body.error, /bench-only.*bench-app/);
    assert.equal((await e.call('POST', 'runs', { application: 'other-app', environment: 'bench-only' })).status, 409);
    // Audit finding 16: an empty suite was queued and reported passed with nothing tested.
    const suite = (await e.query(`INSERT INTO test_suites (application_id, key, name) SELECT application_id, 'EMPTY', 'Empty' FROM test_cases WHERE id = $1 RETURNING id`, [kase])).rows[0]!.id;
    const empty = await e.call('POST', 'executions', { test_suite_id: suite });
    assert.equal(empty.status, 409);
    assert.equal(empty.body.error, 'Nothing to run: the suite has no test cases');
  });

  await t.test('work of a worker that died goes back to the queue, and its late answers are refused', async () => {
    const env = await e.idOf('environments', 'other-env');
    const kase = await e.idOf('test_cases', 'OTHER-1');
    const id = await e.queue(env, [kase]);
    const first = await e.claim('w1');
    assert.equal(first?.id, id);
    await e.query(`UPDATE executions SET started_at = now() - interval '5 minutes' WHERE id = $1`, [id]);
    await e.query(`UPDATE workers SET last_heartbeat = now() - interval '5 minutes' WHERE id = 'w1'`);
    await (await import('../apps/api/src/routes/executions.js')).claimHousekeeping(); // the reaper's 15-second turn
    const second = await e.claim('w2');
    assert.equal(second?.id, id, 'requeued and handed to the next worker, not thrown away');
    assert.equal(second.metadata.attempts, 1);
    const old = { 'x-execution-claim': first.claim_id }, mine = { 'x-execution-claim': second.claim_id };
    assert.notEqual(first.claim_id, second.claim_id);
    const result = { test_case_id: kase, status: 'passed' };
    assert.equal((await e.call('GET', `executions/${id}/status`, undefined, old)).body.data.status, 'cancelled');
    assert.equal((await e.call('POST', `executions/${id}/results`, result, old)).body.code, 'execution_cancelled');
    assert.equal((await e.call('POST', `executions/${id}/complete`, { status: 'passed' }, old)).status, 409);
    assert.equal((await e.row(id)).status, 'running');
    assert.equal((await e.call('POST', `executions/${id}/results`, result, mine)).status, 201);
    assert.equal((await e.call('POST', `executions/${id}/complete`, { status: 'passed' }, mine)).status, 200);
    // Finished: a late result is refused and a repeated completion changes nothing (audit finding 6).
    assert.equal((await e.call('POST', `executions/${id}/results`, { ...result, status: 'failed' }, mine)).status, 409);
    assert.equal((await e.call('POST', `executions/${id}/complete`, { status: 'failed' }, mine)).body.data.status, 'passed');
    await clear();
  });

  await t.test('a worker that comes back after the engine forgot it keeps the work it is doing', async () => {
    const env = await e.idOf('environments', 'other-env');
    const id = await e.queue(env, [await e.idOf('test_cases', 'OTHER-1')]);
    assert.equal((await e.claim('w1'))?.id, id);
    await e.query(`DELETE FROM workers WHERE id = 'w1'`);
    assert.equal((await e.call('POST', 'workers/w1/heartbeat', {})).status, 404);
    await e.call('POST', 'workers/register', { id: 'w1', name: 'w1', capabilities: ['http'], resume: true });
    assert.equal((await e.row(id)).status, 'running');
    await clear();
  });

  await t.test('a drained worker can be put back to work', async () => {
    await e.call('POST', 'workers/w2/drain', {});
    assert.equal((await e.call('POST', 'workers/w2/resume', {})).body.data.status, 'online');
  });
});

// Audit finding 6: a worker that lost its run (requeued, closed by the reaper, cancelled) could still write results into it.
test('only the worker running an execution may post a result into it', () => {
  const mine = { 'x-execution-claim': 'c1' };
  assert.equal(notHeld(mine, { status: 'running', claim_id: 'c1' }), null);
  assert.equal(notHeld({}, { status: 'preparing', claim_id: 'c1' }), null, 'an older worker that sends no claim is taken while the run is live');
  assert.match(notHeld(mine, { status: 'running', claim_id: 'c2' })!, /handed to another worker/);
  assert.match(notHeld(mine, { status: 'queued', claim_id: null })!, /queued, not running/);
  assert.match(notHeld({}, { status: 'failed', claim_id: 'c1' })!, /failed, not running/);
  assert.equal(notHeld(mine, { status: 'cancelled', claim_id: 'c1' }), 'Execution was cancelled');
});
