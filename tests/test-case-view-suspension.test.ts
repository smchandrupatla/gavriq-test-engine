/**
 * The Test case view's API: linked runs, editing (and edits surviving a
 * catalogue reseed), soft delete / restore, and suspend / resume — with
 * suspension enforced by every planner and at claim time (apps/api/src/suspension.ts).
 *
 * Pure helpers are tested always. The route tests need a Postgres that is safe
 * to write to and run only when TEST_DATABASE_URL is set; they apply the schema
 * into a fresh, uniquely named schema and drop it at the end, so they never
 * touch an engine's own data. Locally (Docker, no Node on the host):
 *
 *   docker network create te-test-net
 *   docker run -d --rm --name te-test-pg --network te-test-net -e POSTGRES_USER=pg -e POSTGRES_PASSWORD=pg -e POSTGRES_DB=te postgres:16-alpine
 *   docker run --rm --network te-test-net -e TEST_DATABASE_URL=postgres://pg:pg@te-test-pg:5432/te … npx tsx --test tests/test-case-view-suspension.test.ts
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { changedColumns, keepEdited } from '../apps/api/src/catalog/user-edits.ts';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = `te_case_view_${process.pid}_${Date.now().toString(36)}`;
if (DB_URL) {
  // Must be set before the db client module is first imported — every module that
  // reaches db/client.ts is therefore imported dynamically below.
  process.env.DATABASE_URL = DB_URL;
  process.env.PG_SCHEMA = SCHEMA;
}

describe('test case view — pure helpers', () => {
  it('counts only real changes as a person\'s edit', () => {
    const before = { name: 'A', objective: 'x', tags: ['a'], steps: [{ action: 'request', url: 'u', text: 'Do it', expected: 'OK' }], owner_id: null };
    // The form sends steps back with empty testData / attachments and an empty owner.
    const resaved = { ...before, owner_id: '', steps: [{ action: 'request', url: 'u', text: 'Do it', expected: 'OK', testData: '', attachments: [] }] };
    assert.deepEqual(changedColumns(before, resaved), []);
    const edited = { ...before, objective: 'y', tags: ['a', 'b'] };
    assert.deepEqual(changedColumns(before, edited).sort(), ['objective', 'tags']);
  });

  it('builds a seed assignment that keeps an edited column', () => {
    assert.equal(
      keepEdited('name'),
      `name = CASE WHEN 'name' = ANY(test_cases.user_edited_fields) THEN test_cases.name ELSE EXCLUDED.name END`
    );
    assert.match(keepEdited('lifecycle', `'active'`), /ELSE 'active' END$/);
  });

  it('words suspension and left-out cases plainly', async () => {
    const { leftOutMessage, suspendedRemark } = await import('../apps/api/src/suspension.ts');
    assert.equal(suspendedRemark('waiting for the payments fix'), 'Skipped – suspended: waiting for the payments fix');
    assert.equal(suspendedRemark(''), 'Skipped – suspended (no reason given)');
    assert.equal(leftOutMessage([]), null);
    assert.equal(
      leftOutMessage([{ id: '1', key: 'A', reason: 'suspended', detail: '' }, { id: '2', key: 'B', reason: 'removed', detail: '' }]),
      '2 cases were left out (1 suspended, 1 removed).'
    );
  });

  it('says what happened to a case in each run', async () => {
    const { linkedOutcome, linkedRunsSummary } = await import('../apps/api/src/routes/test-bench.ts');
    assert.equal(linkedOutcome(null, 'queued').outcome_label, 'Queued – waiting for a worker');
    assert.equal(linkedOutcome(null, 'running').outcome, 'running');
    assert.equal(linkedOutcome(null, 'cancelled').outcome_label, 'Cancelled before this case ran');
    assert.equal(linkedOutcome(null, 'failed').outcome, 'not_reached');
    assert.equal(linkedOutcome('timed_out', 'failed').outcome_label, 'Failed – timed out');
    assert.equal(linkedOutcome('skipped', 'passed', { suspended: true }).outcome_label, 'Skipped – suspended');
    assert.equal(linkedRunsSummary({ linked: 0, ran: 0, pending: 0, not_run: 0 }, null), 'Not run yet — no run has included this case.');
    assert.equal(linkedRunsSummary({ linked: 2, ran: 0, pending: 1, not_run: 1 }, null), 'Not run yet — waiting in 1 run; 1 run ended or were cancelled before reaching it.');
    assert.equal(linkedRunsSummary({ linked: 1, ran: 1, pending: 0, not_run: 0 }, { outcome_label: 'Passed', environment: 'stage' }), 'Ran 1 time; latest: Passed on stage.');
  });
});

describe('test case view — routes (needs TEST_DATABASE_URL)', { skip: DB_URL ? false : 'TEST_DATABASE_URL not set' }, () => {
  let app: any;
  let db: typeof import('../apps/api/src/db/client.ts');
  let appId = '';
  let envId = '';
  let suiteId = '';
  const ids: Record<string, string> = {};
  const inject = async (method: string, url: string, body?: unknown) => {
    const res = await app.inject({ method, url, ...(body !== undefined ? { payload: body as any } : {}) });
    return { status: res.statusCode as number, body: res.body ? JSON.parse(res.body) : {} };
  };
  const runsOf = async (ref: string) => (await inject('GET', `/api/v1/test-cases/${ref}/runs`)).body;

  before(async () => {
    db = await import('../apps/api/src/db/client.ts');
    await db.migrate();
    const Fastify = (await import('fastify')).default;
    const { testCaseRoutes } = await import('../apps/api/src/routes/test-cases.ts');
    const { testBenchRoutes } = await import('../apps/api/src/routes/test-bench.ts');
    const { executionRoutes } = await import('../apps/api/src/routes/executions.ts');
    app = Fastify();
    await app.register(testCaseRoutes);
    await app.register(testBenchRoutes);
    await app.register(executionRoutes);
    await app.ready();

    appId = (await db.query(`INSERT INTO applications (key, name) VALUES ('case-view-app', 'Case view app') RETURNING id`)).rows[0]!.id;
    envId = (await db.query(`INSERT INTO environments (key, name, env_type) VALUES ('case-view-env', 'Case view env', 'development') RETURNING id`)).rows[0]!.id;
    suiteId = (await db.query(`INSERT INTO test_suites (key, name, application_id, suite_type) VALUES ('case-view-suite', 'Case view suite', $1, 'smoke') RETURNING id`, [appId])).rows[0]!.id;
    for (const [n, key] of [['a', 'CV-A'], ['b', 'CV-B'], ['c', 'CV-C']] as const) {
      const created = await inject('POST', '/api/v1/test-cases', {
        key, name: `Case view ${key}`, application_id: appId, status: 'active', execution_method: 'http', automation_status: 'automated',
        objective: `Confirm case ${key} works`, steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', text: 'Ask for health', expected: 'It answers' }],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      ids[n] = created.body.data.id;
    }
    for (const [i, n] of ['a', 'b', 'c'].entries()) {
      await db.query('INSERT INTO test_case_suites (test_case_id, test_suite_id, sort_order) VALUES ($1,$2,$3)', [ids[n], suiteId, i]);
    }
  });

  after(async () => {
    if (!db) return;
    await app?.close();
    await db.pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`).catch(() => undefined);
    await db.pool.end();
  });

  it('links every run that included the case, with or without a result, and says "Not run yet" plainly', async () => {
    let r = await runsOf(ids.a!);
    assert.equal(r.never_run, true);
    assert.deepEqual(r.data, []);
    assert.equal(r.summary, 'Not run yet — no run has included this case.');

    const q = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.a, ids.b], environment_id: envId, requested_by: 'operator.one' });
    assert.equal(q.status, 202, JSON.stringify(q.body));
    const execId = q.body.data.id;
    r = await runsOf('CV-A');
    assert.equal(r.data.length, 1);
    assert.equal(r.data[0].execution_id, execId);
    assert.equal(r.data[0].outcome, 'queued');
    assert.equal(r.data[0].environment, 'case-view-env');
    assert.equal(r.data[0].triggered_by, 'operator.one');
    assert.equal(r.never_run, true);
    assert.match(r.summary, /^Not run yet — waiting in 1 run/);

    const claimed = await inject('POST', '/api/v1/executions/claim', { worker_id: 'case-view-worker' });
    assert.equal(claimed.status, 200);
    assert.equal((await runsOf(ids.a!)).data[0].outcome, 'running');

    const posted = await inject('POST', `/api/v1/executions/${execId}/results`, { test_case_id: ids.a, status: 'passed', duration_ms: 1234, remarks: ['Asked for health: it answered.'] });
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    await inject('POST', `/api/v1/executions/${execId}/complete`, { status: 'passed' });
    r = await runsOf(ids.a!);
    assert.equal(r.data[0].outcome, 'passed');
    assert.equal(r.data[0].duration_ms, 1234);
    assert.equal(r.latest.status, 'Passed');
    assert.equal(r.never_run, false);
    assert.equal(r.totals.ran, 1);
    // B was in the same run but never reported: the run ended before it.
    assert.equal((await runsOf(ids.b!)).data[0].outcome, 'not_reached');

    const q2 = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.c], environment_id: envId });
    await inject('POST', `/api/v1/executions/${q2.body.data.id}/cancel`, {});
    r = await runsOf(ids.c!);
    assert.equal(r.data[0].outcome, 'cancelled');
    assert.equal(r.data[0].outcome_label, 'Cancelled before this case ran');
  });

  it('edits any case and keeps the edited fields through a catalogue reseed', async () => {
    const before = (await inject('GET', `/api/v1/test-cases/${ids.b}`)).body.data;
    assert.equal(before.editable, true);
    const put = await inject('PUT', `/api/v1/test-cases/${ids.b}`, { objective: 'Confirm case B, as reworded by a person', tags: ['smoke', 'edited'], priority: 'High' });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual([...put.body.changed].sort(), ['objective', 'priority', 'tags']);
    assert.deepEqual(put.body.data.user_edited_fields, ['objective', 'priority', 'tags']);

    // Saving the same form again changes nothing a person can see: nothing more is marked.
    const again = await inject('PUT', `/api/v1/test-cases/${ids.b}`, { objective: 'Confirm case B, as reworded by a person', steps: before.steps.map((s: any) => ({ ...s, testData: '', attachments: [] })) });
    assert.deepEqual(again.body.changed, []);

    // A reseed of the same key, written the way the seeds write (catalog/user-edits.ts).
    await db.query(
      `INSERT INTO test_cases (key, name, objective, application_id, tags, priority, lifecycle)
       VALUES ('CV-B', 'Catalogue name for B', 'Catalogue objective', $1, '{catalogue}', 'p3', 'active')
       ON CONFLICT (key) DO UPDATE SET ${keepEdited('name')}, ${keepEdited('objective')}, ${keepEdited('tags')}, ${keepEdited('priority')}, ${keepEdited('lifecycle', `'active'`)}`,
      [appId]
    );
    const after = (await inject('GET', `/api/v1/test-cases/${ids.b}`)).body.data;
    assert.equal(after.objective, 'Confirm case B, as reworded by a person');
    assert.deepEqual(after.tags, ['smoke', 'edited']);
    assert.equal(after.priority_label, 'High');
    assert.equal(after.name, 'Catalogue name for B', 'a field nobody edited follows the catalogue');

    const reset = await inject('PUT', `/api/v1/test-cases/${ids.b}`, { reset_to_catalog: true });
    assert.deepEqual(reset.body.data.user_edited_fields, []);
  });

  it('deletes softly (archived, out of suites and runs), survives a reseed, and restores', async () => {
    const del = await inject('DELETE', `/api/v1/test-cases/${ids.c}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.equal(del.body.data.lifecycle, 'archived');
    assert.equal(del.body.data.removed, true);
    assert.deepEqual(del.body.removed_from_suites, [suiteId]);
    const list = await inject('GET', '/api/v1/test-cases?application_key=case-view-app&limit=50');
    assert.ok(!list.body.data.some((c: any) => c.id === ids.c), 'a removed case is not listed');
    assert.equal((await inject('POST', `/api/v1/test-cases/${ids.c}/run`, { environment: envId })).status, 409);

    await db.query(
      `INSERT INTO test_cases (key, name, application_id, lifecycle) VALUES ('CV-C', 'Case view CV-C', $1, 'active')
       ON CONFLICT (key) DO UPDATE SET ${keepEdited('lifecycle', `'active'`)}`,
      [appId]
    );
    assert.equal((await inject('GET', `/api/v1/test-cases/${ids.c}`)).body.data.lifecycle, 'archived', 'a reseed does not bring a removed case back');

    const restored = await inject('POST', `/api/v1/test-cases/${ids.c}/restore`, {});
    assert.equal(restored.body.restored, true);
    assert.equal(restored.body.data.lifecycle, 'active');
    assert.deepEqual(restored.body.restored_to_suites, [suiteId]);
    assert.ok(!restored.body.data.user_edited_fields.includes('lifecycle'));
  });

  it('suspends a case: refused for a direct run, left out of run-all, suites, explicit executions and schedules', async () => {
    assert.equal((await inject('POST', `/api/v1/test-cases/${ids.a}/suspend`, {})).status, 400, 'a reason is required');
    const s = await inject('POST', `/api/v1/test-cases/${ids.a}/suspend`, { reason: 'waiting for the health fix', by: 'operator.one' });
    assert.equal(s.status, 200);
    assert.equal(s.body.data.suspended, true);
    assert.equal(s.body.data.suspended_reason, 'waiting for the health fix');

    const direct = await inject('POST', `/api/v1/test-cases/${ids.a}/run`, { environment: envId });
    assert.equal(direct.status, 409);
    assert.equal(direct.body.code, 'case_suspended');

    const plan = await inject('POST', '/api/v1/executions/run-all', { application_key: 'case-view-app', dry_run: true });
    assert.equal(plan.status, 200);
    assert.equal(plan.body.data.total_cases, 2, 'B and C are planned, A is not');
    assert.deepEqual(plan.body.data.left_out_suspended.map((x: any) => x.case_key), ['CV-A']);

    const only = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.a], environment_id: envId });
    assert.equal(only.status, 409);
    const mixed = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.a, ids.b], environment_id: envId });
    assert.equal(mixed.status, 202);
    assert.deepEqual(mixed.body.data.test_case_ids, [ids.b]);
    assert.equal(mixed.body.left_out[0].key, 'CV-A');
    await inject('POST', `/api/v1/executions/${mixed.body.data.id}/cancel`, {});

    const suiteRun = await inject('POST', `/api/v1/test-suites/${suiteId}/run`, { environment: envId });
    assert.equal(suiteRun.status, 202, JSON.stringify(suiteRun.body));
    assert.ok(!suiteRun.body.run.test_case_ids.includes(ids.a));
    assert.equal(suiteRun.body.left_out[0].reason, 'suspended');
    await inject('POST', `/api/v1/executions/${suiteRun.body.run.id}/cancel`, {});

    const batch = await inject('POST', '/api/v1/test-cases/run-batch', { ids: [ids.a], environment: envId });
    assert.equal(batch.status, 409);

    const { resolveTarget } = await import('../apps/api/src/schedule/service.ts');
    assert.deepEqual(await resolveTarget(db.pool, { scope: 'cases', case_ids: [ids.a!, ids.b!] } as any), [ids.b]);
    assert.ok(!(await resolveTarget(db.pool, { scope: 'suites', suite_ids: [suiteId] } as any)).includes(ids.a!));
  });

  it('skips a case suspended after its run was queued, when the run is claimed', async () => {
    await inject('POST', `/api/v1/test-cases/${ids.b}/resume`, {});
    await inject('POST', `/api/v1/test-cases/${ids.a}/resume`, {});
    const q = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.a, ids.b], environment_id: envId });
    assert.equal(q.status, 202);
    await inject('POST', `/api/v1/test-cases/${ids.a}/suspend`, { reason: 'flaky since the last deploy' });

    const claimed = await inject('POST', '/api/v1/executions/claim', { worker_id: 'case-view-worker' });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.data.id, q.body.data.id);
    assert.deepEqual(claimed.body.data.test_case_ids, [ids.b], 'the worker gets only the runnable case');
    assert.deepEqual(claimed.body.data.skipped_suspended_case_ids, [ids.a]);
    const r = await runsOf(ids.a!);
    assert.equal(r.data[0].outcome, 'skipped');
    assert.equal(r.data[0].outcome_label, 'Skipped – suspended');
    assert.deepEqual(r.data[0].remarks, ['Skipped – suspended: flaky since the last deploy']);
    await inject('POST', `/api/v1/executions/${q.body.data.id}/complete`, { status: 'passed' });

    // Every case of a queued run suspended: closed as skipped, no worker gets it.
    const q2 = await inject('POST', '/api/v1/executions', { test_case_ids: [ids.b], environment_id: envId });
    await inject('POST', `/api/v1/test-cases/${ids.b}/suspend`, { reason: 'environment not ready' });
    const none = await inject('POST', '/api/v1/executions/claim', { worker_id: 'case-view-worker' });
    assert.equal(none.status, 204);
    const st = await db.query('SELECT status::text AS status FROM executions WHERE id = $1', [q2.body.data.id]);
    assert.equal(st.rows[0]!.status, 'skipped');
  });

  it('resumes a case: it runs again', async () => {
    const res = await inject('POST', `/api/v1/test-cases/${ids.a}/resume`, {});
    assert.equal(res.body.resumed, true);
    assert.equal(res.body.data.suspended, false);
    const run = await inject('POST', `/api/v1/test-cases/${ids.a}/run`, { environment: envId });
    assert.equal(run.status, 202, JSON.stringify(run.body));
    await inject('POST', `/api/v1/executions/${run.body.run.id}/cancel`, {});
    const list = await inject('GET', '/api/v1/test-cases?application_key=case-view-app&suspended=1&limit=50');
    assert.deepEqual(list.body.data.map((c: any) => c.key), ['CV-B']);
  });
});
