/**
 * Per-application Dashboard and daily Quality Insights.
 *
 *   - dashboard/shape.ts: KPI tiles, per-type rows and status words (pure)
 *   - insights/daily.ts: the daily schedule (due / next run / edit rules), PATCH validation
 *   - insights/analysis.ts: the extra concrete recommendations (failure cluster,
 *     untested test types, slow cases)
 *   - static checks that the console wires the Dashboard screen and the Daily review panel
 *   - with ENGINE_IT_BASE set: the live endpoints, and that seeding is idempotent
 *     (two reads give one daily job per application, unchanged)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { emptyTally, headlineOf, healthOf, insightSummary, kpisOf, passRate, suiteResult, tallyBy, typeRows } from '../apps/api/src/dashboard/shape.ts';
import { dailyCron, dueSlot, lastOccurrence, nextRunAt, parseTimeOfDay, readDailyPatch, describeDaily } from '../apps/api/src/insights/daily.ts';
import { buildSnapshot, type SnapshotInput } from '../apps/api/src/insights/snapshot.ts';
import { AnalysisSchema, rulesAnalysis } from '../apps/api/src/insights/analysis.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(path.join(here, '..', ...p), 'utf8');

describe('dashboard shaping', () => {
  it('computes pass rate over verdicts only', () => {
    assert.equal(passRate({ passed: 3, failed: 1 }), 75);
    assert.equal(passRate({ passed: 0, failed: 0 }), null);
    assert.equal(passRate({ passed: 2, failed: 1 }), 66.7);
  });

  it('names the state of a group of cases in one word', () => {
    assert.equal(healthOf({ total: 0, passed: 0, failed: 0, other: 0, not_run: 0 }), 'not_run');
    assert.equal(healthOf({ total: 4, passed: 0, failed: 0, other: 0, not_run: 4 }), 'not_run');
    assert.equal(healthOf({ total: 4, passed: 3, failed: 0, other: 0, not_run: 1 }), 'passing');
    assert.equal(healthOf({ total: 4, passed: 3, failed: 1, other: 0, not_run: 0 }), 'mixed');
    assert.equal(healthOf({ total: 2, passed: 0, failed: 2, other: 0, not_run: 0 }), 'failing');
  });

  it('gives a suite its last result from its members', () => {
    assert.equal(suiteResult({ total: 0, passed: 0, failed: 0, other: 0, not_run: 0 }), 'empty');
    assert.equal(suiteResult({ total: 3, passed: 3, failed: 0, other: 0, not_run: 0 }), 'passed');
    assert.equal(suiteResult({ total: 3, passed: 2, failed: 0, other: 0, not_run: 1 }), 'partial');
    assert.equal(suiteResult({ total: 3, passed: 2, failed: 1, other: 0, not_run: 0 }), 'failed');
    assert.equal(suiteResult({ total: 3, passed: 0, failed: 0, other: 0, not_run: 3 }), 'not_run');
  });

  it('tallies latest results by console type and labels the rows', () => {
    const cases = [
      { id: 'a', bucket: 'passed' as const, automated: true, last_at: '2026-11-28T10:00:00Z' },
      { id: 'b', bucket: 'failed' as const, automated: true, last_at: '2026-11-29T10:00:00Z' },
      { id: 'c', bucket: 'not_run' as const, automated: false, last_at: null },
      { id: 'd', bucket: 'other' as const, automated: true, last_at: null },
    ];
    const types: Record<string, string> = { a: 'e2eGui', b: 'e2eGui', c: 'smoke' };
    const rows = typeRows(tallyBy(cases, (id) => types[id] || 'other'), { e2eGui: 'E2E GUI tests', smoke: 'Smoke tests' });
    assert.deepEqual(rows.map((r) => [r.type, r.label, r.total]), [['e2eGui', 'E2E GUI tests', 2], ['smoke', 'Smoke tests', 1], ['other', 'Uncategorised', 1]]);
    const gui = rows[0]!;
    assert.equal(gui.passed, 1);
    assert.equal(gui.failed, 1);
    assert.equal(gui.automated, 2);
    assert.equal(gui.pass_rate, 50);
    assert.equal(gui.health, 'mixed');
    assert.equal(gui.last_result_at, '2026-11-29T10:00:00Z');
  });

  it('builds the KPI tiles and a plain headline', () => {
    const live = { ...emptyTally(), total: 10, passed: 6, failed: 2, other: 0, not_run: 2, automated: 9 };
    const k = kpisOf({
      catalog: { total: 13, by_lifecycle: { active: 10, archived: 2, draft: 1 }, suspended: 1, live },
      runs: { last_24h: 2, last_7d: 5, last_30d: 9, active: 1 },
      results: { last_24h: { total: 20, passed: 18, failed: 2 }, last_7d: { total: 50, passed: 40, failed: 10 } },
      lastRun: { id: 'g1', name: 'Nightly', status: 'failed', created_at: '2026-11-29T06:00:00Z', finished_at: null },
    });
    assert.equal(k.total_cases, 13);
    assert.equal(k.active_cases, 10);
    assert.equal(k.archived_cases, 2);
    assert.equal(k.suspended_cases, 1);
    assert.equal(k.manual_cases, 1);
    assert.equal(k.never_run_cases, 2);
    assert.equal(k.latest_pass_rate, 75);
    assert.equal(k.pass_rate_last_7d, 80);
    assert.equal(k.runs_in_progress, 1);
    const h = headlineOf('Sand Bench', k);
    assert.match(h, /Sand Bench has 10 active test cases; 6 pass and 2 fail/);
    assert.match(h, /2 have never run/);
    assert.match(h, /"Nightly", ended failed/);
  });

  it('trims a stored review to its verdict, top findings and recommendations', () => {
    const findings = Array.from({ length: 7 }, (_, i) => ({ severity: 'high', area: 'coverage', title: `F${i}`, recommendation: `Do ${i}`, case_keys: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], detail: 'x', evidence: [] }));
    const s = insightSummary({ id: 'i', version: 3, status: 'ready', headline: 'H', verdict: 'watch', findings, suggestions: [{ priority: 'now', title: 'S', detail: 'D', effort: 'S', impact: 'I' }] })!;
    assert.equal(s.findings.length, 5);
    assert.equal(s.findings_total, 7);
    assert.equal(s.findings[0]!.case_keys.length, 6);
    assert.deepEqual(s.suggestions, [{ priority: 'now', title: 'S', detail: 'D', effort: 'S' }]);
    assert.equal(insightSummary(undefined), null);
  });
});

describe('daily insights schedule', () => {
  const row = (over: Record<string, unknown> = {}) => ({ enabled: true, time_of_day: '06:00', timezone: 'UTC', last_slot: null as string | null, ...over });

  it('reads a time of day in the forms people type', () => {
    assert.equal(parseTimeOfDay('6:00'), '06:00');
    assert.equal(parseTimeOfDay('0630'), '06:30');
    assert.equal(parseTimeOfDay(' 23:59 '), '23:59');
    assert.equal(parseTimeOfDay('24:00'), null);
    assert.equal(parseTimeOfDay('25:99'), null);
    assert.equal(parseTimeOfDay('soon'), null);
    assert.equal(dailyCron('06:30'), '30 6 * * *');
  });

  it('is due once the time has passed today and not before', () => {
    assert.equal(dueSlot(row(), new Date('2026-11-29T05:59:00Z'))!.toISOString(), '2026-11-28T06:00:00.000Z',
      'before 06:00 the slot still open is yesterday\'s (a fresh application catches up once)');
    assert.equal(dueSlot(row({ last_slot: '2026-11-28T06:00:00Z' }), new Date('2026-11-29T05:59:00Z')), null, 'yesterday already written');
    assert.equal(dueSlot(row({ last_slot: '2026-11-28T06:00:00Z' }), new Date('2026-11-29T06:00:30Z'))!.toISOString(), '2026-11-29T06:00:00.000Z');
    assert.equal(dueSlot(row({ last_slot: '2026-11-29T06:00:00Z' }), new Date('2026-11-29T18:00:00Z')), null, 'at most once a day');
    assert.equal(dueSlot(row({ enabled: false }), new Date('2026-11-29T07:00:00Z')), null, 'paused');
  });

  it('honours the time zone of the schedule', () => {
    // 06:00 in New York (EST, UTC-5) is 11:00 UTC.
    const ny = row({ timezone: 'America/New_York', last_slot: '2026-11-28T11:00:00Z' });
    assert.equal(dueSlot(ny, new Date('2026-11-29T10:59:00Z')), null);
    assert.equal(dueSlot(ny, new Date('2026-11-29T11:00:00Z'))!.toISOString(), '2026-11-29T11:00:00.000Z');
    assert.equal(nextRunAt(ny, new Date('2026-11-29T10:00:00Z'))!.toISOString(), '2026-11-29T11:00:00.000Z');
  });

  it('reports the next run: now when due, else the next occurrence, none when paused', () => {
    const now = new Date('2026-11-29T07:00:00Z');
    assert.equal(nextRunAt(row(), now)!.toISOString(), now.toISOString());
    assert.equal(nextRunAt(row({ last_slot: '2026-11-29T06:00:00Z' }), now)!.toISOString(), '2026-11-30T06:00:00.000Z');
    assert.equal(nextRunAt(row({ enabled: false }), now), null);
  });

  it('marks the occurrence that just passed as done when edited, so an edit never fires at once', () => {
    const now = new Date('2026-11-29T10:00:00Z');
    const passed = lastOccurrence('08:00', 'UTC', now)!;
    assert.equal(passed.toISOString(), '2026-11-29T08:00:00.000Z');
    assert.equal(dueSlot(row({ time_of_day: '08:00', last_slot: passed.toISOString() }), now), null);
    assert.equal(nextRunAt(row({ time_of_day: '08:00', last_slot: passed.toISOString() }), now)!.toISOString(), '2026-11-30T08:00:00.000Z');
  });

  it('validates an edit', () => {
    assert.deepEqual(readDailyPatch({ enabled: false, time_of_day: '7:15', timezone: 'Europe/London', window_days: 14 }), { fields: { enabled: false, time_of_day: '07:15', timezone: 'Europe/London', window_days: 14 } });
    assert.match((readDailyPatch({ time_of_day: '25:99' }) as any).error, /time_of_day/);
    assert.match((readDailyPatch({ timezone: 'Mars/Olympus' }) as any).error, /timezone/);
    assert.match((readDailyPatch({ window_days: 0 }) as any).error, /window_days/);
    assert.match((readDailyPatch({ enabled: 'yes' }) as any).error, /enabled/);
    assert.match((readDailyPatch({}) as any).error, /Nothing to change/);
  });

  it('describes the job in plain words for the screen', () => {
    const d = describeDaily({ application_id: 'a', application_key: 'sand-bench', application_name: 'Sand Bench', enabled: true, time_of_day: '06:00', timezone: 'UTC', window_days: 30, last_slot: '2026-11-29T06:00:00Z' }, new Date('2026-11-29T07:00:00Z'), true);
    assert.equal(d.next_run_at, '2026-11-30T06:00:00.000Z');
    assert.equal(d.cron_expression, '0 6 * * *');
    assert.match(d.description, /Every day at 06:00 \(UTC\)/);
    assert.equal(d.ticker_running, true);
  });

  it('seeds idempotently and claims each day with a compare-and-set', () => {
    const src = read('apps', 'api', 'src', 'insights', 'daily.ts');
    assert.match(src, /INSERT INTO insights_schedules[\s\S]*ON CONFLICT \(application_id\) DO NOTHING/);
    assert.match(src, /WHERE application_id = \$1 AND \(last_slot IS NULL OR last_slot < \$2\)/);
    assert.match(read('apps', 'api', 'src', 'db', 'schema.sql'), /CREATE TABLE IF NOT EXISTS insights_schedules/);
    assert.match(read('apps', 'api', 'src', 'server.ts'), /startDailyInsightsTicker\(app\.log\)/);
  });
});

describe('built-in rules give concrete recommendations', () => {
  const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;
  const kase = (n: number, type = 'api') => ({ id: `c${n}`, key: `TC-${n}`, name: `Case ${n}`, test_type: type, execution_method: 'http', severity: 'medium', priority: 'p2', automation_status: 'automated', lifecycle: 'active', steps: [{ action: 'request', expected_status: 200, expect_json: [{}, {}] }], assertions: [], validation_rules: {}, script: null, has_description: true, has_expected: true });
  const input = (): SnapshotInput => {
    const cases = [1, 2, 3, 4, 5].map((n) => kase(n)).concat([6, 7, 8].map((n) => kase(n, 'security')));
    const executions = [{ id: 'e1', status: 'failed', trigger_source: 'schedule', environment_id: 'stg', created_at: at(28), build: null }];
    const results = [1, 2, 3, 4].map((n) => ({ test_case_id: `c${n}`, execution_id: 'e1', status: 'failed', classification: 'assertion_failure', duration_ms: 90_000, message: 'expected 200 but got 503', created_at: at(28) }))
      .concat([{ test_case_id: 'c5', execution_id: 'e1', status: 'passed', classification: null as any, duration_ms: 1000, message: null as any, created_at: at(28) }]);
    return {
      now: at(29), timeZone: 'UTC', windowDays: 30, retentionDays: null,
      application: { id: 'app', key: 'demo', name: 'Demo' }, cases, executions, results, resultsTruncated: false,
      environments: [{ id: 'stg', key: 'staging', name: 'Staging', env_type: 'staging', status: 'active', base_url: null, deployment: { commit: 'abcdef1234567890' }, listed: true }],
      builds: [], schedules: { total: 1, enabled: 1 }, suites: 2, evidence: { verdicts: 5, with_evidence: 5 },
    } as SnapshotInput;
  };

  it('names the failure cluster, the untested test type and the slow cases', () => {
    const a = rulesAnalysis(buildSnapshot(input()), null);
    assert.ok(AnalysisSchema.safeParse(a).success);
    const titles = a.findings.map((f) => f.title);
    assert.ok(titles.some((t) => /One failure message explains 4 failures across 4 cases/.test(t)), titles.join(' | '));
    assert.ok(titles.some((t) => /1 test type with no results at all/.test(t)), titles.join(' | '));
    assert.ok(titles.some((t) => /4 cases take more than a minute/.test(t)), titles.join(' | '));
    const untested = a.findings.find((f) => /no results at all/.test(f.title))!;
    assert.match(untested.recommendation, /security/);
    assert.ok(a.suggestions.length >= 3);
  });
});

describe('console wiring', () => {
  const app = read('apps', 'api', 'public', 'catalog', 'app.js');
  const dash = read('apps', 'api', 'public', 'catalog', 'dashboard.js');
  const insights = read('apps', 'api', 'public', 'catalog', 'insights.js');

  it('puts the Dashboard in the navigation and routes #/dashboard[/<app>] to it', () => {
    assert.match(app, /navItem\('dashboard',null,'Dashboard'\)/);
    assert.match(app, /v==='dashboard'\)\{state\.view='dashboard';state\.dashApp=arg;\}/);
    assert.match(app, /loadBundle\('\/catalog\/dashboard\.js'\)/);
    assert.match(dash, /\/api\/v1\/dashboard\/applications\//);
    assert.match(dash, /function renderDashboardView\(/);
  });

  it('draws every section the dashboard promises, linking to case and run screens', () => {
    for (const heading of ['Where every active case stands', 'What the test cases are', 'How runs have gone', 'Recent runs', 'Failing most often', 'Flaky cases', 'Suites', 'Quality insights']) {
      assert.ok(dash.includes(heading), `missing section "${heading}"`);
    }
    assert.match(dash, /#\/case\//);
    assert.match(dash, /#\/run\//);
    assert.match(dash, /id="dbApp"/);
  });

  it('shows the daily review on the Quality insights screen with an edit form', () => {
    assert.match(insights, /\/api\/v1\/insights\/daily\?application_key=/);
    assert.match(insights, /class="card qi-daily"/);
    assert.match(insights, /data-qi-act="daily-save"/);
  });
});

const BASE = process.env.ENGINE_IT_BASE?.replace(/\/$/, '');
describe('live endpoints', { skip: !BASE && 'set ENGINE_IT_BASE to run' }, () => {
  const get = async (p: string) => { const r = await fetch(`${BASE}${p}`); return { status: r.status, body: (await r.json()) as any }; };

  it('answers the application dashboard', async () => {
    const r = await get('/api/v1/dashboard/applications/sand-bench');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.application.key, 'sand-bench');
    assert.ok(r.body.data.kpis.total_cases > 0);
    assert.ok(Array.isArray(r.body.data.by_type));
    assert.equal((await get('/api/v1/dashboard/applications/nope-nope')).status, 404);
  });

  it('seeds one daily job per application, idempotently', async () => {
    const apps = (await get('/api/v1/applications')).body.data;
    const first = (await get('/api/v1/insights/daily')).body.data;
    const second = (await get('/api/v1/insights/daily')).body.data;
    assert.equal(first.length, apps.length);
    assert.deepEqual(second.map((d: any) => [d.application_key, d.time_of_day, d.timezone]), first.map((d: any) => [d.application_key, d.time_of_day, d.timezone]));
  });
});
