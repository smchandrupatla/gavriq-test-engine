/**
 * Code work through the real engine routes and database, with throwaway repositories and a stand-in Jira: a failing case's
 * application gets fixed and the case proves it, and a Jira issue goes from the board to a check-in. Needs GPW_TEST_DATABASE_URL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NEEDS_DB, engine } from './helpers/engine-db.js';
import { readWorkPolicies } from '../apps/api/src/app-work.js';
import { Jira, jqlFor, plain } from '../apps/builder/src/jira.js';
import { handle } from '../apps/builder/src/work.js';
import { Repo } from '../apps/builder/src/repo.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

test('the file in the repository is valid and every application in it is switched off', async () => {
  const all = await readWorkPolicies();
  assert.ok(Object.keys(all).length >= 3);
  assert.deepEqual(Object.values(all).filter((p) => p.enabled), []);
});

test('two switched-on applications never take the same Jira issues', async (t) => {
  const file = join(mkdtempSync(join(tmpdir(), 'work-')), 'w.json');
  t.after(() => rmSync(join(file, '..'), { recursive: true, force: true }));
  const app = (label: string | null) => ({ enabled: true, repo: 'a/b', source: ['src/**'], tests: ['tests/**'], checks: [['x']], jira: { project: 'KAN', label } });
  for (const [a, b, ok] of [['x', 'y', true], ['x', 'x', false], ['x', null, false], [null, 'x', false]] as const) {
    writeFileSync(file, JSON.stringify({ one: app(a), two: app(b) }));
    if (ok) await readWorkPolicies(file); else await assert.rejects(readWorkPolicies(file), /same Jira issues/);
  }
});

test('code work', NEEDS_DB, async (t) => {
  const e = await engine(t);
  await e.app.register((await import('../apps/api/src/routes/work-items.js')).workItemRoutes);
  const { workTick } = await import('../apps/api/src/work-items.js');
  const { ingestExecution } = await import('../apps/api/src/defects/service.js');
  const { sendToManager, updateDefectLog } = await import('../apps/api/src/defect-log.js');
  const home = mkdtempSync(join(tmpdir(), 'work-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));

  // Two throwaway applications the engine has no other knowledge of.
  const remotes: Record<string, string> = {};
  for (const app of ['shop', 'bank']) {
    const remote = remotes[app] = join(home, app + '.git'), dir = join(home, app);
    git(home, 'init', '-q', '--bare', '-b', 'main', remote); git(home, 'clone', '-q', remote, dir);
    mkdirSync(join(dir, 'src')); mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'src/n.cjs'), 'module.exports = 1;\n'); writeFileSync(join(dir, 'tests/a.test.cjs'), "require('node:test')('a', () => {});\n");
    git(dir, 'checkout', '-q', '-B', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start'); git(dir, 'push', '-q', 'origin', 'main');
  }
  const file = process.env.APP_WORK_FILE = join(home, 'app-work.json');
  t.after(() => { delete process.env.APP_WORK_FILE; });
  const base = { enabled: true, second_check: false, source: ['src/**'], tests: ['tests/**'], checks: [['node', '--test']] };
  const policies: Record<string, any> = {
    shop: { ...base, repo: 'x/shop', after_checkin: 'rerun', environment: 'shop-env' },
    bank: { ...base, repo: 'x/bank', jira: { project: 'BNK', label: 'engine-worker' } },
  };
  const save = () => writeFileSync(file, JSON.stringify(policies));
  save();
  const env = await e.environment('shop-env', ['shop']);
  const kase = await e.testCase('shop', 'SHOP-N');
  await e.testCase('bank', 'BANK-1');

  const engineOf = { async post(path: string, body: Record<string, unknown>) {
    const r = await e.call('POST', path, body);
    if (r.status >= 400) throw new Error(`HTTP ${r.status}: ${r.body?.error}`);
    return r.body?.data ?? null;
  } };
  const claim = (id = 'builder-1') => engineOf.post('work-items/claim', { worker_id: id });
  const makes = (n: number) => async ({ dir }: { dir: string }) => {
    writeFileSync(join(dir, 'src/n.cjs'), `module.exports = ${n};\n`);
    writeFileSync(join(dir, `tests/n${n}.test.cjs`), `require('node:test')('n', () => require('node:assert').ok(require('../src/n.cjs') >= ${n}));\n`);
    return { verdict: 'changed' as const, summary: `It is ${n} now.` };
  };
  const work = (c: any, writer: any, jira: any = null) => handle(c, { engine: engineOf, writer, jira, pulseMs: 50,
    repo: new Repo(c.item.application_key, c.policy, join(home, 'work'), { WORK_REMOTE_SHOP: remotes.shop, WORK_REMOTE_BANK: remotes.bank }) });
  const show = async (key: string) => (await e.call('GET', 'work-items/' + key)).body.data;
  const finish = async (run: string, status: string) => {
    const x = (await e.query(`SELECT id FROM executions WHERE metadata->>'run_group' = $1`, [run])).rows[0] as any;
    await e.query(`UPDATE executions SET status = $2::execution_status, finished_at = now() WHERE id = $1`, [x.id, status]);
    await e.query(`INSERT INTO execution_results (execution_id, test_case_id, status, message, started_at, finished_at) VALUES ($1, $2, $3::execution_status, 'n is 1, expected more', now(), now())`, [x.id, kase, status]);
    return x.id as string;
  };

  let log: any;
  await t.test('a failure is not handed out until its defect is released and judged the application\'s fault', async () => {
    await e.queue(env, [kase], { run_group: 'run-1', application_key: 'shop' });
    await ingestExecution(await finish('run-1', 'failed'));
    assert.equal(await claim(), null, 'held for a person');
    log = (await e.query(`SELECT id, key FROM defect_log WHERE case_key = 'SHOP-N'`)).rows[0];
    await sendToManager(log.id, 'satish');
    assert.equal(await claim(), null, 'released, but nobody said whose fault it is');
    await updateDefectLog(log.id, { resolution: 'fix_test_case' }, 'satish');
    assert.equal(await claim(), null, 'the test is wrong, so the application is left alone');
    await updateDefectLog(log.id, { resolution: 'fix_application' }, 'satish');
  });

  let key = '';
  await t.test('a builder fixes it, checks in, and the engine runs the case again', async () => {
    policies.shop.enabled = false; save();
    assert.equal(await claim(), null, 'switched off');
    policies.shop.enabled = true; save();
    const c = await claim();
    key = c.item.key;
    assert.equal(c.item.case_key, 'SHOP-N'); assert.match(c.item.detail.failure, /expected more/);
    assert.equal(await claim('builder-2'), null, 'one builder at a time');
    const r = await work(c, makes(2));
    assert.equal(r.outcome, 'checked_in', r.reason);
    const w = await show(key);
    assert.equal(w.status, 'proving'); assert.equal(w.commit_sha, git(remotes.shop!, 'rev-parse', 'main')); assert.equal(w.claim_id, undefined);
    assert.ok(w.events.some((x: any) => x.event === 'checked_in' && /not reviewed by a person/.test(x.detail)));
    assert.equal((await e.query(`SELECT status, fix_ref FROM defects`)).rows[0]!.status, 'fixed');
  });

  await t.test('the case still fails: it is tried again with what happened, then proved, and the engine verifies the defect', async () => {
    await finish((await show(key)).proof_run_id, 'failed');
    await workTick();
    assert.equal((await show(key)).status, 'queued');
    const c = await claim();
    assert.match(c.earlier[0], /still fails/);
    const r = await work(c, makes(3));
    assert.equal(r.outcome, 'checked_in', r.reason);
    await finish((await show(key)).proof_run_id, 'passed');
    await workTick();
    assert.equal((await show(key)).status, 'proved');
    const report = (await e.query(`SELECT status, rerun_execution_id FROM defect_reports`)).rows[0] as any;
    assert.equal(report.status, 'rerunning', 'only the engine\'s own rerun verifies a defect');
  });

  // ---- Jira
  const board: Record<string, any> = {};
  const seen: string[] = [];
  const issue = (k: string, summary: string, over: object = {}) => { board[k] = { key: k, status: 'To Do', comments: [] as string[],
    fields: { summary, issuetype: { name: 'Bug' }, priority: { name: 'High' }, labels: ['engine-worker'], assignee: null, description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'n must be 2' }] }] } }, ...over }; };
  const server = createServer(async (req, res) => {
    let text = ''; for await (const part of req) text += part;
    const body = text ? JSON.parse(text) : null, path = req.url!.replace('/rest/api/3/', '').split('?')[0]!;
    seen.push(`${req.method} ${path}`);
    assert.equal(req.headers.authorization, 'Basic ' + Buffer.from('w@example.com:tok').toString('base64'));
    const send = (x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(x === undefined ? '' : JSON.stringify(x)); };
    if (path === 'search/jql') return send({ issues: Object.values(board).filter((i) => i.status === 'To Do') });
    const [, k, what] = path.split('/'), i = board[k!];
    if (!what && req.method === 'GET') return send({ key: k, fields: { ...i.fields, status: { name: i.status, statusCategory: { key: i.status === 'To Do' ? 'new' : 'indeterminate' } } } });
    if (what === 'comment') { i.comments.push(plain(body.body)); return send({}); }
    if (what === 'transitions' && req.method === 'GET') return send({ transitions: ['To Do', 'In Progress', 'In Review', 'Done'].map((name, id) => ({ id: String(id), to: { name, statusCategory: { key: name === 'Done' ? 'done' : 'x' } } })) });
    if (what === 'transitions') { i.status = ['To Do', 'In Progress', 'In Review', 'Done'][Number(body.transition.id)]; return send(undefined); }
    if (req.method === 'PUT') { i.fields.labels.push(body.update.labels[0].add); return send(undefined); }
    res.statusCode = 404; send({});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const jira = Jira.fromEnvironment({ WORK_JIRA_URL: `http://127.0.0.1:${(server.address() as any).port}`, WORK_JIRA_EMAIL: 'w@example.com', WORK_JIRA_TOKEN: 'tok' })!;
  const { readBoards } = await import('../apps/builder/src/agent.js');

  await t.test('a Jira issue goes from the board to a check-in and In Review, never to Done', async () => {
    issue('BNK-1', 'The number is wrong');
    assert.equal(await readBoards(jira, engineOf), 1);
    assert.equal(await readBoards(jira, engineOf), 0, 'listed once');
    const c = await claim();
    assert.equal(c.item.kind, 'jira_task'); assert.equal(c.item.detail.description, 'n must be 2');
    const r = await work(c, makes(2), jira);
    assert.equal(r.outcome, 'checked_in', r.reason);
    assert.equal(board['BNK-1'].status, 'In Review');
    assert.match(board['BNK-1'].comments.at(-1), new RegExp(`${r.commit_sha}[^]*Not reviewed by a person`));
    assert.equal(await jira.move('BNK-1', 'Done'), false);
    assert.equal((await show(c.item.key)).status, 'checked_in');
  });

  await t.test('what the board or the policy does not offer is refused by the engine', async () => {
    const offer = (application: string, over: object) => e.call('POST', 'work-items/offer', { application, worker_id: 'b', issue: { key: 'BNK-9', title: 'x', type: 'Bug', labels: ['engine-worker'], ...over } });
    assert.match((await offer('bank', { labels: [] })).body.error, /does not carry the label/);
    assert.match((await offer('bank', { key: 'KAN-9' })).body.error, /not in bank's project/);
    assert.match((await offer('bank', { type: 'Epic' })).body.error, /workers take/);
    assert.match((await offer('shop', {})).body.error, /no Jira board/);
    assert.equal((await offer('nothing', {})).status, 409);
  });

  await t.test('security-sensitive work waits for a person\'s go; an issue someone took is left alone', async () => {
    issue('BNK-2', 'Reset password link expires too soon');
    await readBoards(jira, engineOf);
    assert.equal(await claim(), null);
    const item = (await e.call('GET', 'work-items?application=bank')).body.data.find((x: any) => x.source_ref === 'BNK-2');
    assert.equal((await e.call('POST', `work-items/${item.key}/go`, { by: 'satish' })).body.data.go_by, 'satish');
    board['BNK-2'].fields.assignee = { accountId: 'someone' };
    const r = await work(await claim(), makes(9), jira);
    assert.equal(r.outcome, 'needs_person'); assert.match(r.reason, /given to someone/);
  });

  await t.test('"ask" holds the finished change; an OK for another change is refused; approved, it goes in', async () => {
    policies.bank.delivery = 'ask'; save();
    issue('BNK-3', 'The number has to be five');
    await readBoards(jira, engineOf);
    const head = git(remotes.bank!, 'rev-parse', 'main');
    const r = await work(await claim(), makes(5), jira);
    assert.equal(r.outcome, 'awaiting_ok'); assert.equal(git(remotes.bank!, 'rev-parse', 'main'), head);
    const w = (await e.call('GET', 'work-items?status=awaiting_ok')).body.data[0];
    const full = await show(w.key);
    assert.match(full.patch, /module\.exports = 5/);
    assert.equal((await e.call('POST', `work-items/${w.key}/approve`, { by: 'satish', patch_sha: 'x' })).status, 409);
    await e.call('POST', `work-items/${w.key}/approve`, { by: 'satish', patch_sha: full.patch_sha });
    const done = await work(await claim(), async () => { throw new Error('not written again'); }, jira);
    assert.equal(done.outcome, 'checked_in', done.reason);
    policies.bank.delivery = 'direct'; save();
  });

  await t.test('a builder that dies gives the work back; its late answers are refused; out of attempts, a person is asked', async () => {
    issue('BNK-4', 'The number has to be six');
    await readBoards(jira, engineOf);
    const c = await claim('dead');
    await e.query(`UPDATE work_items SET lease_until = now() - interval '1 minute' WHERE id = $1`, [c.item.id]);
    const c2 = await claim('alive');
    assert.equal(c2.item.id, c.item.id); assert.equal(c2.item.attempts, 2);
    for (const step of ['progress', 'may-check-in', 'complete'])
      assert.equal((await e.call('POST', `work-items/${c.item.id}/${step}`, { claim_id: c.item.claim_id, outcome: 'checked_in' })).status, 409);
    const r = await work(c2, async () => { throw new Error('the writer broke'); }, jira);
    assert.equal(r.outcome, 'failed');
    assert.equal((await show(c.item.key)).status, 'needs_person');
    assert.ok(board['BNK-4'].fields.labels.includes('needs-owner'));
    assert.equal((await e.call('POST', `work-items/${c.item.key}/retry`, { by: 'satish' })).body.data.status, 'queued');
    assert.equal((await e.call('POST', `work-items/${c.item.key}/cancel`, { by: 'satish' })).body.data.status, 'cancelled');
    await readBoards(jira, engineOf);
    assert.equal(await claim(), null, 'cancelled stays cancelled');
  });

  await t.test('a check-in without its proof is not recorded, and the page can say why nothing moves', async () => {
    issue('BNK-5', 'The number has to be seven');
    await readBoards(jira, engineOf);
    const c = await claim();
    assert.equal((await e.call('POST', `work-items/${c.item.id}/complete`, { claim_id: c.item.claim_id, outcome: 'checked_in', commit_sha: 'a'.repeat(40), checks: {} })).status, 400);
    policies.shop.enabled = false; save();
    const apps = (await e.call('GET', 'work-items/applications')).body.data;
    assert.match(apps.find((a: any) => a.application === 'shop').reason, /switched off/);
  });
});

test('the search takes only free issues the policy names', () => {
  const q = jqlFor({ project: 'KAN', label: 'engine-worker', types: ['Bug'], in_progress: 'In Progress', review: 'In Review' });
  assert.match(q, /project = "KAN" AND statusCategory = "To Do" AND assignee is EMPTY AND labels = "engine-worker"/);
  assert.match(q, /not in \(.*"needs-owner"/);
  assert.throws(() => new Jira('http://jira.example.com', 'x'), /https/);
});
