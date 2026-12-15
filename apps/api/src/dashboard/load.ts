/**
 * Application dashboard — the aggregates behind GET /api/v1/dashboard/applications/:key.
 *
 * Built to stay fast on an application with ~10,000 cases and many runs:
 *   - each case's latest result is found once (DISTINCT ON over the
 *     (test_case_id, created_at DESC) index) inside one statement that returns
 *     the stored-type breakdown, the suite table and the per-case buckets as
 *     JSON, so the catalogue is scanned once;
 *   - runs are grouped by metadata.run_group in SQL; only the most recent
 *     groups are joined to their results;
 *   - trend, top failures and flaky cases read the results inside the window only.
 * The console type of each case (Sand Bench types such as e2eGui or
 * apiPortalIntegration) comes from the same cached classifier the sidebar uses.
 */
import { query } from '../db/client.js';
import { defaultTimeZone } from '../cron.js';
import { getClassifyCache } from '../routes/ui.js';
import { describeDaily, listDaily, seedDailyInsights } from '../insights/daily.js';
import { STABILITY_WINDOW, summariseStability, type StabilityCase } from './stability.js';
import {
  emptyTally, headlineOf, insightSummary, kpisOf, passRate, suiteResult, tallyBy, typeRows,
  type Bucket, type Tally,
} from './shape.js';

const FAILED = `('failed','error','timed_out')`;
const BUCKET = (s: string) => `CASE WHEN ${s} IS NULL THEN 'not_run' WHEN ${s} = 'passed' THEN 'passed' WHEN ${s} IN ${FAILED} THEN 'failed' ELSE 'other' END`;

/**
 * How a suspended case is recorded, if the repository records it: a lifecycle
 * value 'suspended' always counts; a boolean `suspended` / `is_suspended` or a
 * timestamp `suspended_at` column counts when the schema has one.
 */
let suspendedExpr: { sql: string; at: number } | null = null;
async function suspendedSql(): Promise<string> {
  if (suspendedExpr && Date.now() - suspendedExpr.at < 300_000) return suspendedExpr.sql;
  const { rows } = await query<{ column_name: string; data_type: string }>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'test_cases'
       AND column_name IN ('suspended','is_suspended','suspended_at')`
  );
  const parts = [`tc.lifecycle::text = 'suspended'`];
  for (const r of rows) parts.push(r.data_type === 'boolean' ? `COALESCE(tc.${r.column_name}, false)` : `tc.${r.column_name} IS NOT NULL`);
  suspendedExpr = { sql: `(${parts.join(' OR ')})`, at: Date.now() };
  return suspendedExpr.sql;
}

function clampDays(v: unknown, def: number): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 90) : def;
}

export async function resolveDashboardApplication(ref: string): Promise<{ id: string; key: string; name: string; description: string | null; types: unknown } | null> {
  const { rows } = await query<any>(
    `SELECT id, key, name, description, status,
            COALESCE(metadata->'types', metadata->'sandbench_types', '[]'::jsonb) AS types
     FROM applications WHERE id::text = $1 OR key = $1`,
    [ref]
  );
  return rows[0] ?? null;
}

/** Short cache of each application's stability counts: the window scan reads many result rows and the tiles do not need second-by-second freshness. */
const stabilityCache = new Map<string, { at: number; value: Promise<StabilityCase[]> }>();

/**
 * Per live case: how many of its last STABILITY_WINDOW results exist, how many passed, and the pass streak from the newest.
 * Reads results of the last 60 days only (a case that has not run for two months has no recent stability to report).
 * Cached for 30 seconds per application; callers fold the rows with summariseStability().
 */
async function loadStabilityCases(appId: string, live: string): Promise<StabilityCase[]> {
  const hit = stabilityCache.get(appId);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;
  const value = query<any>(
    `WITH r AS (
       SELECT er.test_case_id, er.status = 'passed' AS ok,
              row_number() OVER (PARTITION BY er.test_case_id ORDER BY er.created_at DESC) AS rn
       FROM execution_results er JOIN test_cases tc ON tc.id = er.test_case_id
       WHERE tc.application_id = $1 AND ${live} AND er.status IN ('passed','failed','error','timed_out')
         AND er.created_at > now() - interval '60 days'
     ),
     w AS (SELECT * FROM r WHERE rn <= $2)
     SELECT tc.id, tc.key, tc.name, count(*)::int AS n, count(*) FILTER (WHERE w.ok)::int AS passed,
            COALESCE(min(w.rn) FILTER (WHERE NOT w.ok) - 1, count(*))::int AS streak
     FROM w JOIN test_cases tc ON tc.id = w.test_case_id GROUP BY tc.id`,
    [appId, STABILITY_WINDOW]
  ).then((res) => res.rows as StabilityCase[]);
  stabilityCache.set(appId, { at: Date.now(), value });
  value.catch(() => stabilityCache.delete(appId));
  return value;
}

export async function loadApplicationDashboard(app: { id: string; key: string; name: string; description?: string | null; types?: unknown }, opts: { days?: unknown; runs?: unknown } = {}) {
  const days = clampDays(opts.days, 14);
  const runLimit = Math.min(50, Math.max(1, Math.floor(Number(opts.runs)) || 12));
  const tz = defaultTimeZone();
  const suspended = await suspendedSql();
  const LIVE = `(tc.lifecycle NOT IN ('archived','deprecated') AND NOT ${suspended})`;

  const typeLabels: Record<string, string> = {};
  for (const t of (Array.isArray(app.types) ? app.types : []) as any[]) if (t?.key) typeLabels[t.key] = String(t.label || t.title || t.key);

  const [catalog, lifecycle, runWindows, resultWindows, recent, trend, topFailing, flaky, insight, classify] = await Promise.all([
    // One pass over the catalogue: latest result per case, then three views of it.
    query(
      `WITH latest AS (
         SELECT DISTINCT ON (er.test_case_id) er.test_case_id, er.status::text AS status, er.created_at, er.duration_ms
         FROM execution_results er JOIN test_cases tc ON tc.id = er.test_case_id
         WHERE tc.application_id = $1
         ORDER BY er.test_case_id, er.created_at DESC
       ),
       c AS (
         SELECT tc.id, tc.key, tc.name, tc.test_type::text AS test_type, ${LIVE} AS live,
                tc.automation_status::text IN ('automated','partially_automated') AS automated,
                ${BUCKET('l.status')} AS bucket, l.created_at AS last_at, l.duration_ms
         FROM test_cases tc LEFT JOIN latest l ON l.test_case_id = tc.id
         WHERE tc.application_id = $1
       ),
       by_type AS (
         SELECT test_type AS type, count(*)::int AS total,
                count(*) FILTER (WHERE bucket = 'passed')::int AS passed,
                count(*) FILTER (WHERE bucket = 'failed')::int AS failed,
                count(*) FILTER (WHERE bucket = 'other')::int AS other,
                count(*) FILTER (WHERE bucket = 'not_run')::int AS not_run,
                count(*) FILTER (WHERE automated)::int AS automated,
                max(last_at) AS last_result_at,
                (array_agg(name ORDER BY key))[1:3] AS samples
         FROM c WHERE live GROUP BY test_type
       ),
       suites AS (
         SELECT s.id, s.key, s.name, s.suite_type, count(c.id)::int AS total,
                count(c.id) FILTER (WHERE c.bucket = 'passed')::int AS passed,
                count(c.id) FILTER (WHERE c.bucket = 'failed')::int AS failed,
                count(c.id) FILTER (WHERE c.bucket = 'other')::int AS other,
                count(c.id) FILTER (WHERE c.bucket = 'not_run')::int AS not_run,
                count(c.id) FILTER (WHERE c.automated)::int AS automated,
                max(c.last_at) AS last_result_at,
                sum(c.duration_ms)::bigint AS latest_duration_ms
         FROM test_suites s
         LEFT JOIN test_case_suites m ON m.test_suite_id = s.id
         LEFT JOIN c ON c.id = m.test_case_id AND c.live
         WHERE s.application_id = $1
         GROUP BY s.id
       )
       SELECT
         (SELECT count(*)::int FROM c) AS total,
         (SELECT count(*)::int FROM test_cases tc WHERE tc.application_id = $1 AND ${suspended}) AS suspended,
         (SELECT COALESCE(json_agg(by_type), '[]') FROM by_type) AS by_type,
         (SELECT COALESCE(json_agg(suites ORDER BY suites.name), '[]') FROM suites) AS suites,
         (SELECT COALESCE(json_agg(json_build_array(id, bucket, automated, last_at)), '[]') FROM c WHERE live) AS cases`,
      [app.id]
    ),
    query(`SELECT lifecycle::text AS lifecycle, count(*)::int AS n FROM test_cases WHERE application_id = $1 GROUP BY 1`, [app.id]),
    query(
      `SELECT count(DISTINCT COALESCE(metadata->>'run_group', id::text)) FILTER (WHERE created_at > now() - interval '24 hours')::int AS last_24h,
              count(DISTINCT COALESCE(metadata->>'run_group', id::text)) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d,
              count(DISTINCT COALESCE(metadata->>'run_group', id::text))::int AS last_30d,
              count(DISTINCT COALESCE(metadata->>'run_group', id::text)) FILTER (WHERE status IN ('queued','preparing','running'))::int AS active
       FROM executions WHERE metadata->>'application_key' = $1 AND created_at > now() - interval '30 days'`,
      [app.key]
    ),
    query(
      `SELECT count(*) FILTER (WHERE er.created_at > now() - interval '24 hours')::int AS total_24h,
              count(*) FILTER (WHERE er.created_at > now() - interval '24 hours' AND er.status = 'passed')::int AS passed_24h,
              count(*) FILTER (WHERE er.created_at > now() - interval '24 hours' AND er.status IN ${FAILED})::int AS failed_24h,
              count(*)::int AS total_7d,
              count(*) FILTER (WHERE er.status = 'passed')::int AS passed_7d,
              count(*) FILTER (WHERE er.status IN ${FAILED})::int AS failed_7d
       FROM execution_results er JOIN test_cases tc ON tc.id = er.test_case_id
       WHERE tc.application_id = $1 AND er.created_at > now() - interval '7 days'`,
      [app.id]
    ),
    // Most recent runs (one row per run_group), then the results of those runs only.
    query(
      `WITH g AS (
         SELECT COALESCE(e.metadata->>'run_group', e.id::text) AS id,
                min(e.created_at) AS created_at, min(e.started_at) AS started_at, max(e.finished_at) AS finished_at,
                (array_agg(COALESCE(e.name, e.key) ORDER BY e.created_at))[1] AS name,
                (array_agg(e.key ORDER BY e.created_at))[1] AS key,
                max(e.trigger_source) AS trigger_source, max(e.requested_by) AS requested_by,
                (array_agg(e.environment_id) FILTER (WHERE e.environment_id IS NOT NULL))[1] AS environment_id,
                max(e.metadata->>'application_version') AS application_version,
                sum(cardinality(e.test_case_ids))::int AS planned,
                count(*)::int AS executions,
                array_agg(e.id) AS ids,
                CASE WHEN count(*) FILTER (WHERE e.status IN ('queued','preparing','running')) > 0 THEN 'running'
                     WHEN count(*) FILTER (WHERE e.status IN ${FAILED}) > 0 THEN 'failed'
                     WHEN count(*) FILTER (WHERE e.status = 'cancelled') = count(*) THEN 'cancelled'
                     ELSE 'passed' END AS status
         FROM executions e
         WHERE e.metadata->>'application_key' = $1
         GROUP BY 1 ORDER BY min(e.created_at) DESC LIMIT ${runLimit}
       )
       SELECT g.id, g.key, g.name, g.status, g.trigger_source, g.requested_by, g.application_version,
              g.created_at, g.started_at, g.finished_at, g.planned, g.executions,
              env.key AS environment_key, env.name AS environment_name,
              CASE WHEN g.started_at IS NULL THEN NULL
                   ELSE (extract(epoch FROM (COALESCE(g.finished_at, now()) - g.started_at)) * 1000)::bigint END AS duration_ms,
              r.done, r.passed, r.failed, r.skipped
       FROM g
       LEFT JOIN environments env ON env.id = g.environment_id
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS done,
                count(*) FILTER (WHERE er.status = 'passed')::int AS passed,
                count(*) FILTER (WHERE er.status IN ${FAILED})::int AS failed,
                count(*) FILTER (WHERE er.status NOT IN ('passed','failed','error','timed_out'))::int AS skipped
         FROM execution_results er WHERE er.execution_id = ANY(g.ids)
       ) r ON true
       ORDER BY g.created_at DESC`,
      [app.key]
    ),
    query(
      `SELECT to_char(date_trunc('day', er.created_at AT TIME ZONE $3), 'YYYY-MM-DD') AS day,
              count(DISTINCT COALESCE(e.metadata->>'run_group', e.id::text))::int AS runs,
              count(*) FILTER (WHERE er.status = 'passed')::int AS passed,
              count(*) FILTER (WHERE er.status IN ${FAILED})::int AS failed,
              count(*) FILTER (WHERE er.status NOT IN ('passed','failed','error','timed_out'))::int AS other
       FROM execution_results er
       JOIN test_cases tc ON tc.id = er.test_case_id
       JOIN executions e ON e.id = er.execution_id
       WHERE tc.application_id = $1 AND er.created_at > now() - make_interval(days => $2)
       GROUP BY 1 ORDER BY 1`,
      [app.id, days, tz]
    ),
    query(
      `SELECT tc.id, tc.key, tc.name, tc.test_type::text AS test_type,
              count(*)::int AS runs,
              count(*) FILTER (WHERE er.status IN ${FAILED})::int AS failures,
              max(er.created_at) FILTER (WHERE er.status IN ${FAILED}) AS last_failed_at,
              (array_agg(er.status::text ORDER BY er.created_at DESC))[1] AS latest_status,
              (array_agg(left(er.message, 240) ORDER BY er.created_at DESC) FILTER (WHERE er.status IN ${FAILED}))[1] AS last_message
       FROM execution_results er JOIN test_cases tc ON tc.id = er.test_case_id
       WHERE tc.application_id = $1 AND er.created_at > now() - make_interval(days => $2)
       GROUP BY tc.id
       HAVING count(*) FILTER (WHERE er.status IN ${FAILED}) > 0
       ORDER BY failures DESC, last_failed_at DESC
       LIMIT 10`,
      [app.id, days]
    ),
    // Flaky: switched between pass and fail at least twice on the same environment.
    query(
      `WITH r AS (
         SELECT er.test_case_id, e.environment_id, er.created_at, er.status = 'passed' AS ok
         FROM execution_results er
         JOIN test_cases tc ON tc.id = er.test_case_id
         JOIN executions e ON e.id = er.execution_id
         WHERE tc.application_id = $1 AND er.created_at > now() - make_interval(days => $2)
           AND er.status IN ('passed','failed','error','timed_out')
       ),
       f AS (
         SELECT test_case_id, ok, lag(ok) OVER (PARTITION BY test_case_id, environment_id ORDER BY created_at) AS prev FROM r
       ),
       agg AS (
         SELECT test_case_id, count(*)::int AS verdicts, count(*) FILTER (WHERE ok)::int AS passed,
                count(*) FILTER (WHERE NOT ok)::int AS failed,
                count(*) FILTER (WHERE prev IS NOT NULL AND prev <> ok)::int AS flips
         FROM f GROUP BY test_case_id
       )
       SELECT tc.id, tc.key, tc.name, a.verdicts, a.passed, a.failed, a.flips, count(*) OVER ()::int AS total
       FROM agg a JOIN test_cases tc ON tc.id = a.test_case_id
       WHERE a.flips >= 2
       ORDER BY a.flips DESC, a.verdicts DESC LIMIT 10`,
      [app.id, days]
    ),
    query(
      `SELECT id, version, status, analyst, model, trigger_source, created_at, completed_at,
              analysis->>'headline' AS headline, analysis->>'verdict' AS verdict, snapshot->'kpis' AS kpis,
              analysis->'findings' AS findings, analysis->'suggestions' AS suggestions
       FROM quality_insights WHERE application_id = $1 AND status = 'ready'
       ORDER BY version DESC LIMIT 1`,
      [app.id]
    ),
    getClassifyCache(app.key).catch(() => null),
  ]);

  const cat = catalog.rows[0] || {};
  const stabilityCases = await loadStabilityCases(app.id, LIVE).catch(() => [] as StabilityCase[]);
  const byLifecycle: Record<string, number> = {};
  for (const r of lifecycle.rows) byLifecycle[r.lifecycle] = r.n;

  // Per-case buckets: [id, bucket, automated, last_at]
  const caseRows = ((cat.cases || []) as Array<[string, Bucket, boolean, string | null]>).map(([id, bucket, automated, last_at]) => ({ id, bucket, automated, last_at }));
  const live: Tally = emptyTally();
  for (const c of caseRows) { live.total++; live[c.bucket]++; if (c.automated) live.automated++; }

  // Console types (what the sidebar calls a type). Samples come from the stored-type rows where they match.
  const consoleTypes = classify
    ? typeRows(tallyBy(caseRows, (id) => classify.typeByCaseId.get(id) || 'other'), typeLabels)
    : [];
  const storedTypes = typeRows(((cat.by_type || []) as any[]).map((r) => [r.type, r] as [string, any]), {});

  const runs = recent.rows.map((r: any) => ({
    id: r.id, key: r.key, name: r.name, status: r.status,
    passed: r.passed ?? 0, failed: r.failed ?? 0, skipped: r.skipped ?? 0, done: r.done ?? 0, planned: r.planned ?? 0,
    executions: r.executions, duration_ms: r.duration_ms == null ? null : Number(r.duration_ms),
    environment_key: r.environment_key, environment_name: r.environment_name,
    triggered_by: r.requested_by || r.trigger_source || 'manual', trigger_source: r.trigger_source,
    application_version: r.application_version,
    created_at: r.created_at, started_at: r.started_at, finished_at: r.finished_at,
    pass_rate: passRate({ passed: r.passed ?? 0, failed: r.failed ?? 0 }),
  }));
  const rw = runWindows.rows[0] || {};
  const res = resultWindows.rows[0] || {};
  const kpis = kpisOf({
    catalog: { total: cat.total ?? 0, by_lifecycle: byLifecycle, suspended: cat.suspended ?? 0, live },
    runs: { last_24h: rw.last_24h ?? 0, last_7d: rw.last_7d ?? 0, last_30d: rw.last_30d ?? 0, active: rw.active ?? 0 },
    results: {
      last_24h: { total: res.total_24h ?? 0, passed: res.passed_24h ?? 0, failed: res.failed_24h ?? 0 },
      last_7d: { total: res.total_7d ?? 0, passed: res.passed_7d ?? 0, failed: res.failed_7d ?? 0 },
    },
    lastRun: runs[0] ? { id: runs[0].id, name: runs[0].name, status: runs[0].status, created_at: runs[0].created_at, finished_at: runs[0].finished_at } : null,
  });

  await seedDailyInsights().catch(() => 0);
  const daily = (await listDaily(app.id).catch(() => []))[0];

  return {
    application: { id: app.id, key: app.key, name: app.name, description: app.description ?? null },
    generated_at: new Date().toISOString(),
    window_days: days,
    time_zone: tz,
    headline: headlineOf(app.name, kpis),
    kpis,
    by_lifecycle: byLifecycle,
    latest_status: { passed: live.passed, failed: live.failed, other: live.other, not_run: live.not_run },
    stability: summariseStability(stabilityCases, live.not_run),
    by_type: consoleTypes,
    by_test_type: storedTypes,
    trend: trend.rows.map((t: any) => ({ ...t, pass_rate: passRate(t) })),
    recent_runs: runs,
    top_failing: topFailing.rows,
    flaky: { total: flaky.rows[0]?.total ?? 0, cases: flaky.rows.map(({ total: _t, ...r }: any) => ({ ...r, pass_rate: passRate(r) })) },
    suites: ((cat.suites || []) as any[]).map((s) => ({
      id: s.id, key: s.key, name: s.name, suite_type: s.suite_type,
      cases: s.total, passed: s.passed, failed: s.failed, other: s.other, not_run: s.not_run, automated: s.automated,
      last_result_at: s.last_result_at, latest_duration_ms: s.latest_duration_ms == null ? null : Number(s.latest_duration_ms),
      result: suiteResult(s), pass_rate: passRate(s),
    })),
    insights: insightSummary(insight.rows[0]),
    daily_insights: daily ? describeDaily(daily) : null,
  };
}
