/**
 * KAN-2050 — "Every suite execution fails: the worker emits failure_classification 'atomic_contract_violation', which the
 * database enum does not have."
 *
 * What went wrong: the worker refuses an HTTP case whose step uses a {{variable}} that neither the environment settings nor
 * an earlier step provides (validateCaseShape in apps/worker/src/case-shape.ts, called from apps/worker/src/worker.ts) and
 * reports it as one failed result labelled atomic_contract_violation. The label was missing from the failure_classification
 * enum, so saving the result answered 500 (22P02 "invalid input value for enum"), the worker kept failing, and after 20
 * failed cases in a row its circuit breaker stopped the run as failed.
 *
 * What holds now, and what this file keeps true:
 *   - schema.sql adds the label to the enum (ALTER TYPE ... ADD VALUE IF NOT EXISTS, applied at every API boot by migrate());
 *   - apps/api/src/classification.ts lists it, keeps it unchanged, and files any label it does not know as "unknown";
 *   - the results route passes every posted label through normaliseClassification before it reaches the database;
 *   - the worker's refusal result carries a label the engine keeps unchanged, and counts as a failed case;
 *   - a run with some refused and some passing cases settles on the real results (verdict fail, both counted) and the
 *     breaker does not stop it.
 *
 * The first groups need no database. The last group needs a Postgres that is safe to write to and runs only when
 * TEST_DATABASE_URL is set; it applies schema.sql into a fresh, uniquely named schema and drops it at the end (see
 * tests/test-case-view-suspension.test.ts for a throwaway container). The live-engine counterparts are the catalogue cases
 * TE-CHAOS-REFUSED-CASE-SAVED, TE-CHAOS-REFUSED-RUN-VERDICT and TE-CHAOS-UNKNOWN-LABEL-SAVED
 * (apps/api/src/catalog/engine-quality-cases.ts).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FAILURE_CLASSIFICATIONS, normaliseClassification } from '../apps/api/src/classification.ts';
import { validateCaseShape } from '../apps/worker/src/case-shape.ts';
import { ENGINE_CASES } from '../apps/api/src/catalog/engine-cases.ts';
import { findJargon } from '../apps/api/src/catalog/plain-language.ts';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = `te_kan2050_${process.pid}_${Date.now().toString(36)}`;
if (DB_URL) {
  // Must be set before the db client module is first imported, so every module that reaches it is imported dynamically below.
  process.env.DATABASE_URL = DB_URL;
  process.env.PG_SCHEMA = SCHEMA;
}

const REFUSED = 'atomic_contract_violation';
const root = path.resolve(import.meta.dirname, '..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

/**
 * The enum as a database built from schema.sql ends up with it: the CREATE TYPE list plus every ALTER TYPE ... ADD VALUE.
 * With `withBoot`, also the values migrate() in db/client.ts adds right after it applies schema.sql.
 */
function enumValuesFromSchema(withBoot = false): Set<string> {
  const sql = read('apps/api/src/db/schema.sql');
  const values = new Set<string>();
  const create = sql.match(/CREATE TYPE failure_classification AS ENUM \(([\s\S]*?)\)/);
  assert.ok(create, 'schema.sql defines failure_classification');
  for (const m of (create?.[1] ?? '').matchAll(/'([a-z_]+)'/g)) values.add(m[1] as string);
  for (const m of sql.matchAll(/ALTER TYPE failure_classification ADD VALUE IF NOT EXISTS '([a-z_]+)'/g)) values.add(m[1] as string);
  if (withBoot) {
    for (const m of read('apps/api/src/db/client.ts').matchAll(/failure_classification ADD VALUE IF NOT EXISTS '([a-z_]+)'/g)) values.add(m[1] as string);
  }
  return values;
}

/** The label the worker puts on a case it refuses before running it, read from the refusal block in worker.ts. */
function workerRefusal(): { body: string; classification: string } {
  const src = read('apps/worker/src/worker.ts');
  const block = src.match(/const shapeProblem = validateCaseShape\([^)]*\);\s*if \(shapeProblem\) \{\s*return \{([\s\S]*?)\};/);
  assert.ok(block, 'worker.ts refuses a case when validateCaseShape reports a problem');
  const body = block?.[1] ?? '';
  const label = body.match(/classification:\s*'([a-z_]+)'/);
  assert.ok(label, 'the refusal result carries a classification');
  return { body, classification: label?.[1] as string };
}

/** An HTTP case whose step uses a variable nothing provides, as in tests/worker-case-shape.test.ts. */
const refusedCase = (n: number) => ({
  execution_method: 'http',
  steps: [{ action: 'request', method: 'GET', url: `{{api}}/api/v1/rules/{{rule_id}}?n=${n}` }],
});
/** A well-formed HTTP case: every variable comes from the environment settings. */
const soundCase = (n: number) => ({
  execution_method: 'http',
  steps: [{ action: 'request', method: 'GET', url: `{{api}}/api/v1/health?n=${n}` }],
});
const ENV_VARS = { api: 'http://e', username: 'u0', password: 'p0' };

describe('KAN-2050: the label is a value of the database enum', () => {
  it('schema.sql adds the refusal label to failure_classification', () => {
    assert.ok(enumValuesFromSchema().has(REFUSED), 'the enum a database built from schema.sql ends up with has the label');
    assert.match(read('apps/api/src/db/schema.sql'), /ALTER TYPE failure_classification ADD VALUE IF NOT EXISTS 'atomic_contract_violation'/);
  });

  it('the API-side list and the database enum list the same labels, the refusal label included', () => {
    assert.ok((FAILURE_CLASSIFICATIONS as readonly string[]).includes(REFUSED));
    assert.deepEqual([...FAILURE_CLASSIFICATIONS].sort(), [...enumValuesFromSchema(true)].sort());
  });
});

describe('KAN-2050: what the engine does with a label it is sent', () => {
  it('keeps the refusal label exactly as sent', () => {
    assert.equal(normaliseClassification(REFUSED), REFUSED);
    assert.equal(normaliseClassification(`  ${REFUSED}  `), REFUSED, 'surrounding spaces do not turn it into unknown');
  });

  it('files a label it does not know as unknown instead of passing it on to the database', () => {
    assert.equal(normaliseClassification('label_from_a_newer_worker'), 'unknown');
    assert.equal(normaliseClassification('atomic_contract'), 'unknown', 'a near miss is not the label');
    assert.equal(normaliseClassification(null), null);
    assert.equal(normaliseClassification(''), null);
  });

  it('the results route sends every posted label through that guard and nothing else reaches the enum column', () => {
    const route = read('apps/api/src/routes/executions.ts');
    assert.match(route, /import \{ normaliseClassification \} from '\.\.\/classification\.js'/);
    assert.match(route, /normaliseClassification\(b\.classification\)/);
    assert.equal((route.match(/b\.classification/g) || []).length, 1, 'the posted label is read only inside the guard');
    assert.match(route, /\$9::failure_classification/, 'the result is stored in the enum column');
  });
});

describe('KAN-2050: the worker refuses a case with an unresolved variable and labels it so the engine keeps the label', () => {
  it('refuses an HTTP case whose step uses a variable nothing provides, and says which one', () => {
    const problem = validateCaseShape(refusedCase(1), ENV_VARS);
    assert.ok(problem, 'the pre-flight check refuses the case');
    assert.match(problem as string, /^step 1: references unresolved \{\{rule_id\}\}/);
  });

  it('lets a well-formed case through to be run', () => {
    assert.equal(validateCaseShape(soundCase(1), ENV_VARS), null);
  });

  it('reports the refusal as one failed result whose label the engine keeps unchanged', () => {
    const { body, classification } = workerRefusal();
    assert.equal(classification, REFUSED);
    assert.match(body, /status:\s*'failed'/);
    assert.match(body, /verdict:\s*'fail'/);
    assert.match(body, /message:\s*shapeProblem/, 'the reason in words rides on the result');
    assert.equal(normaliseClassification(classification), classification, 'the engine stores it as sent, not as unknown');
    assert.ok(enumValuesFromSchema().has(classification), 'and the database enum has it');
  });
});

describe('KAN-2050: a suite with refused and passing cases settles on the real results', () => {
  const BREAKER_LIMIT = Number(read('apps/worker/src/worker.ts').match(/const DEFAULT_FAILURE_LIMIT = (\d+);/)?.[1]);

  /** The worker's counting rule, pinned to worker.ts by the assertions in the first test below. */
  function breakerStopsAfter(statuses: string[], limit = BREAKER_LIMIT): number | null {
    let inARow = 0;
    for (const [i, status] of statuses.entries()) {
      if (status === 'passed') inARow = 0;
      else if (status !== 'skipped') inARow++;
      if (inARow >= limit) return i + 1;
    }
    return null;
  }
  /** What the worker reports for each case: the pre-flight refusal, or a pass for a sound case. */
  const reported = (cases: any[]) => cases.map((c) => (validateCaseShape(c, ENV_VARS) ? 'failed' : 'passed'));

  it('counts a refusal as a failed case and lets a passing case reset the count (pinned to worker.ts)', () => {
    const src = read('apps/worker/src/worker.ts');
    assert.equal(BREAKER_LIMIT, 20, 'the default stop limit is 20 failed cases in a row');
    assert.match(src, /if \(result\.status === 'passed'\) consecutiveFailures = 0;/);
    assert.match(src, /else if \(result\.status !== 'skipped'\) consecutiveFailures\+\+;/);
    assert.match(src, /if \(!endurance && consecutiveFailures >= failureLimit\)/);
  });

  it('does not stop a suite in which refused cases are mixed with passing ones', () => {
    // 19 refused, one sound, 19 refused again: the count never reaches 20.
    const cases = [...Array.from({ length: 19 }, (_, i) => refusedCase(i)), soundCase(99), ...Array.from({ length: 19 }, (_, i) => refusedCase(100 + i))];
    const statuses = reported(cases);
    assert.equal(statuses.filter((s) => s === 'failed').length, 38);
    assert.equal(breakerStopsAfter(statuses), null, 'every case is run and reported');
  });

  it('does not stop a suite of 16 refused cases (the size of the suite in the issue); it reports all 16', () => {
    const statuses = reported(Array.from({ length: 16 }, (_, i) => refusedCase(i)));
    assert.equal(breakerStopsAfter(statuses), null);
  });

  it('still stops a run in which 20 cases in a row are refused, after saving each of them', () => {
    const statuses = reported(Array.from({ length: 25 }, (_, i) => refusedCase(i)));
    assert.equal(breakerStopsAfter(statuses), 20, 'the breaker is the guard for a really broken run, and it fires after the 20th result');
  });

  it('settles a mixed suite as a failed run that counts every case and lists each refusal under its label', async () => {
    const { summarize } = await import('../apps/api/src/routes/trigger.ts');
    const cases = [refusedCase(1), soundCase(2), refusedCase(3), soundCase(4)];
    const statuses = reported(cases);
    const label = normaliseClassification(workerRefusal().classification);
    const executions = [{ id: 'e1', key: 'EX-1', status: 'failed', test_case_ids: cases.map((_, i) => `c${i}`), metadata: {} }];
    const results = statuses.map((status, i) => ({
      id: `r${i}`, execution_id: 'e1', test_case_id: `c${i}`, status, classification: status === 'failed' ? label : null, evidence_count: 1,
    }));
    const run = summarize('EX-1', executions, results, 1);
    assert.equal(run.state, 'completed');
    assert.equal(run.verdict, 'fail', 'a real verdict from the real results, not an unfinished or stalled run');
    assert.equal(run.totals.cases, 4);
    assert.equal(run.totals.reported, 4);
    assert.equal(run.totals.passed, 2);
    assert.equal(run.totals.failed, 2);
    assert.equal(run.exit_criteria.all_cases_reported, true);
    assert.deepEqual(results.filter((r) => r.status === 'failed').map((r) => r.classification), [REFUSED, REFUSED]);
  });
});

describe('KAN-2050: the engine catalogue cases that prove it on a running engine', () => {
  type Step = Record<string, any>;
  const KEYS = ['TE-CHAOS-REFUSED-CASE-SAVED', 'TE-CHAOS-REFUSED-RUN-VERDICT', 'TE-CHAOS-UNKNOWN-LABEL-SAVED'];
  const caseOf = (key: string): any => {
    const c = (ENGINE_CASES as any[]).find((x) => x.key === key);
    assert.ok(c, `case ${key} exists in the engine catalogue`);
    return c;
  };
  const postsResult = (c: any): Step[] => (c.steps as Step[]).filter((s) => s.method === 'POST' && /\/executions\/\{\{exec_id\}\}\/results$/.test(s.url));
  const runView = (c: any): Step => (c.steps as Step[]).find((s) => s.method === 'GET' && /\/api\/v1\/runs\/\{\{exec_key\}\}$/.test(s.url)) as Step;
  const checks = (s: Step) => new Map<string, any>((s.expect_json as any[]).map((e) => [e.path, e]));

  it('keeps all three cases in the chaos suite, written for a reader with no technical background, with KAN-2050 in their notes', () => {
    for (const key of KEYS) {
      const c = caseOf(key);
      assert.equal(c.suiteKey, 'te-chaos');
      assert.equal(c.method, 'http');
      assert.equal(findJargon(c.objective), null, `${key}: the objective has no jargon`);
      for (const field of ['description', 'flakinessNotes', 'knownWorkarounds', 'commonFailureCauses']) {
        assert.match(c[field] || '', /KAN-2050/, `${key}: ${field} names the issue`);
      }
      assert.ok(c.tags.includes('kan-2050'), `${key}: tagged with the issue`);
      for (const s of postsResult(c)) assert.ok(s.text && s.expected_text, `${key}: a result step carries its own plain wording`);
    }
  });

  it('the refused-case case posts the refusal label and expects it saved as sent, on the result and in the run view', () => {
    const c = caseOf('TE-CHAOS-REFUSED-CASE-SAVED');
    const [post] = postsResult(c) as [Step];
    assert.equal(post.body.classification, REFUSED);
    assert.equal(post.body.status, 'failed');
    assert.equal(post.expected_status, 201, 'saved, not answered with an error');
    assert.equal(checks(post).get('data.classification')?.equals, REFUSED);
    assert.ok(!JSON.stringify(post.body).includes('{{rule'), 'no curly-brace variable in the reason: the runner would try to fill it in');
    const view = checks(runView(c));
    assert.equal(view.get('data.verdict')?.equals, 'fail');
    assert.equal(view.get('data.problems.0.classification')?.equals, REFUSED);
  });

  it('the mixed-run case reports one refused and one passing case and expects a failed run that counts both', () => {
    const c = caseOf('TE-CHAOS-REFUSED-RUN-VERDICT');
    const posts = postsResult(c);
    assert.deepEqual(posts.map((s) => s.body.status), ['failed', 'passed']);
    assert.equal(posts[0]!.body.classification, REFUSED);
    const view = checks(runView(c));
    for (const [path, want] of [['data.state', 'completed'], ['data.verdict', 'fail'], ['data.totals.cases', 2], ['data.totals.reported', 2], ['data.totals.passed', 1], ['data.totals.failed', 1], ['data.exit_criteria.all_cases_reported', true]] as const) {
      assert.equal(view.get(path)?.equals, want, path);
    }
    assert.equal(view.get('data.problems.0.classification')?.equals, REFUSED);
  });

  it('the unknown-label case posts a label the engine does not list and expects it filed as unknown', () => {
    const c = caseOf('TE-CHAOS-UNKNOWN-LABEL-SAVED');
    const [post] = postsResult(c) as [Step];
    assert.ok(!(FAILURE_CLASSIFICATIONS as readonly string[]).includes(post.body.classification), 'the label really is unknown to the engine');
    assert.equal(post.expected_status, 201);
    assert.equal(checks(post).get('data.classification')?.equals, 'unknown');
    assert.equal(checks(runView(c)).get('data.problems.0.classification')?.equals, 'unknown');
  });
});

describe('KAN-2050: the results route on a database built from schema.sql (needs TEST_DATABASE_URL)', { skip: DB_URL ? false : 'TEST_DATABASE_URL not set' }, () => {
  let app: any;
  let db: typeof import('../apps/api/src/db/client.ts');
  let envId = '';
  let seq = 0;
  const caseIds: Record<string, string> = {};

  const inject = async (method: string, url: string, body?: unknown) => {
    const res = await app.inject({ method, url, ...(body !== undefined ? { payload: body as any } : {}) });
    return { status: res.statusCode as number, body: res.body ? JSON.parse(res.body) : {} };
  };
  /** A run the worker has claimed: the route only needs the execution to exist and not to be cancelled. */
  const newExecution = async (ids: string[]) =>
    (await db.query(
      `INSERT INTO executions (key, environment_id, test_case_ids, status) VALUES ($1, $2, $3::uuid[], 'running') RETURNING id, key`,
      [`EX-2050-${++seq}`, envId, ids]
    )).rows[0] as { id: string; key: string };
  const stored = async (resultId: string) =>
    (await db.query(`SELECT status::text AS status, classification::text AS classification, message, remarks FROM execution_results WHERE id = $1`, [resultId])).rows[0]!;
  /** The result as the worker posts it for a refused case. */
  const refusalBody = (caseId: string) => {
    const reason = 'step 1: references unresolved {{rule_id}} — the atomic contract requires every var to come from env config or a prior step save';
    return { test_case_id: caseId, status: 'failed', verdict: 'fail', duration_ms: 0, message: reason, classification: REFUSED, metrics: {}, evidence: [], remarks: [`Pre-flight: ${reason}.`] };
  };

  before(async () => {
    db = await import('../apps/api/src/db/client.ts');
    await db.migrate();
    const Fastify = (await import('fastify')).default;
    const { executionRoutes } = await import('../apps/api/src/routes/executions.ts');
    app = Fastify();
    await app.register(executionRoutes);
    await app.ready();
    const appId = (await db.query(`INSERT INTO applications (key, name) VALUES ('kan-2050-app', 'KAN-2050 app') RETURNING id`)).rows[0]!.id;
    envId = (await db.query(`INSERT INTO environments (key, name) VALUES ('kan-2050-env', 'KAN-2050 env') RETURNING id`)).rows[0]!.id;
    for (const key of ['KAN-2050-A', 'KAN-2050-B']) {
      caseIds[key] = (await db.query(`INSERT INTO test_cases (key, name, application_id) VALUES ($1, $1, $2) RETURNING id`, [key, appId])).rows[0]!.id;
    }
  });

  after(async () => {
    if (!db) return;
    await app?.close();
    await db.pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`).catch(() => undefined);
    await db.pool.end();
  });

  it('the failure_classification enum of the new database has the refusal label', async () => {
    const { rows } = await db.query(`SELECT unnest(enum_range(NULL::failure_classification))::text AS label`);
    const labels = rows.map((r: any) => r.label);
    assert.ok(labels.includes(REFUSED), `labels in the database: ${labels.join(', ')}`);
    assert.deepEqual([...labels].sort(), [...FAILURE_CLASSIFICATIONS].sort());
  });

  it('saves a refused case as a failed result that keeps its label, its reason and its Pre-flight remark', async () => {
    const exec = await newExecution([caseIds['KAN-2050-A']!]);
    const posted = await inject('POST', `/api/v1/executions/${exec.id}/results`, refusalBody(caseIds['KAN-2050-A']!));
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    assert.equal(posted.body.data.status, 'failed');
    assert.equal(posted.body.data.classification, REFUSED, 'not a 500 and not unknown');
    const row = await stored(posted.body.data.id);
    assert.equal(row.classification, REFUSED);
    assert.match(row.message, /^step 1: references unresolved/);
    assert.match(row.remarks[0], /^Pre-flight: step 1: references unresolved/);
  });

  it('saves a label the database has never heard of as unknown instead of answering with an error', async () => {
    const exec = await newExecution([caseIds['KAN-2050-A']!]);
    const posted = await inject('POST', `/api/v1/executions/${exec.id}/results`, {
      test_case_id: caseIds['KAN-2050-A'], status: 'failed', message: 'a label from a newer worker', classification: 'label_from_a_newer_worker',
    });
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    assert.equal((await stored(posted.body.data.id)).classification, 'unknown');
  });

  it('a run with one refused and one passing case settles as a failed run that counts both results', async () => {
    const a = caseIds['KAN-2050-A']!;
    const b = caseIds['KAN-2050-B']!;
    const exec = await newExecution([a, b]);
    const refused = await inject('POST', `/api/v1/executions/${exec.key}/results`, refusalBody(a));
    assert.equal(refused.status, 201, JSON.stringify(refused.body));
    const passed = await inject('POST', `/api/v1/executions/${exec.key}/results`, { test_case_id: b, status: 'passed', verdict: 'pass', duration_ms: 12, message: 'it passed' });
    assert.equal(passed.status, 201, JSON.stringify(passed.body));
    // What the worker's completion call does to the execution (the route also files defects, which this test leaves out).
    await db.query(`UPDATE executions SET status = 'failed', finished_at = now() WHERE id = $1`, [exec.id]);

    const { loadRun, summarize } = await import('../apps/api/src/routes/trigger.ts');
    const run = await loadRun(exec.key);
    assert.ok(run, 'the run can be read back');
    const summary = summarize(exec.key, run.executions, run.results, 1);
    assert.equal(summary.state, 'completed');
    assert.equal(summary.verdict, 'fail');
    assert.deepEqual(
      { cases: summary.totals.cases, reported: summary.totals.reported, passed: summary.totals.passed, failed: summary.totals.failed },
      { cases: 2, reported: 2, passed: 1, failed: 1 }
    );
    const refusedRow = run.results.find((r: any) => r.case_key === 'KAN-2050-A');
    assert.equal(refusedRow?.classification, REFUSED, 'the refusal is listed under its own label');
  });
});
