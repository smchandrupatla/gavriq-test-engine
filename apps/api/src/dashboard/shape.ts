/**
 * Application dashboard — pure shaping of the aggregates the loader reads
 * (dashboard/load.ts). Everything heavy is counted in SQL; this file turns the
 * counts into the KPI tiles, per-type rows and plain-language status words the
 * console's Dashboard screen draws. No database access, so it is unit-tested.
 */

/** Latest-result bucket of one case. */
export type Bucket = 'passed' | 'failed' | 'other' | 'not_run';

export interface Tally { total: number; passed: number; failed: number; other: number; not_run: number; automated: number }
export interface TypeRow extends Tally {
  type: string; label: string; last_result_at: string | null; samples: string[]; pass_rate: number | null; health: Health;
}
export type Health = 'passing' | 'failing' | 'mixed' | 'not_run';

export const emptyTally = (): Tally => ({ total: 0, passed: 0, failed: 0, other: 0, not_run: 0, automated: 0 });

/** passed ÷ (passed + failed), one decimal; null when nothing has a verdict. Skipped/cancelled are not verdicts. */
export function passRate(t: Pick<Tally, 'passed' | 'failed'>): number | null {
  const n = t.passed + t.failed;
  return n ? Math.round((t.passed / n) * 1000) / 10 : null;
}

/** One word for a group of cases: what a reader sees on the tile. */
export function healthOf(t: Pick<Tally, 'total' | 'passed' | 'failed' | 'other' | 'not_run'>): Health {
  if (!t.total || t.not_run === t.total) return 'not_run';
  if (t.failed) return t.passed ? 'mixed' : 'failing';
  return t.passed ? 'passing' : 'not_run';
}

/** Group status of a suite from its members' latest results. */
export function suiteResult(t: Pick<Tally, 'total' | 'passed' | 'failed' | 'other' | 'not_run'>): 'passed' | 'failed' | 'partial' | 'not_run' | 'empty' {
  if (!t.total) return 'empty';
  if (t.failed) return 'failed';
  if (t.not_run === t.total) return 'not_run';
  if (t.passed === t.total) return 'passed';
  return 'partial';
}

/** Tally per-case latest buckets by a classifier (the console type of each case). */
export function tallyBy(cases: Array<{ id: string; bucket: Bucket; automated: boolean; last_at: string | null }>, typeOf: (id: string) => string) {
  const out = new Map<string, Tally & { last_result_at: string | null }>();
  for (const c of cases) {
    const t = typeOf(c.id);
    const row = out.get(t) || out.set(t, { ...emptyTally(), last_result_at: null }).get(t)!;
    row.total++;
    row[c.bucket]++;
    if (c.automated) row.automated++;
    if (c.last_at && (!row.last_result_at || c.last_at > row.last_result_at)) row.last_result_at = c.last_at;
  }
  return out;
}

export function typeRows(
  rows: Iterable<[string, Tally & { last_result_at: string | null; samples?: string[] }]>,
  labels: Record<string, string>
): TypeRow[] {
  return [...rows]
    .map(([type, t]) => ({
      type, label: labels[type] || (type === 'other' ? 'Uncategorised' : type === 'sit' ? 'SIT' : type),
      total: t.total, passed: t.passed, failed: t.failed, other: t.other, not_run: t.not_run, automated: t.automated,
      last_result_at: t.last_result_at, samples: t.samples || [],
      pass_rate: passRate(t), health: healthOf(t),
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}

export interface CatalogFacts {
  total: number;
  by_lifecycle: Record<string, number>;
  suspended: number;
  live: Tally;
}

/** The KPI tiles, each a number plus a plain sentence saying what it counts. */
export function kpisOf(input: {
  catalog: CatalogFacts;
  runs: { last_24h: number; last_7d: number; last_30d: number; active: number };
  results: { last_24h: Pick<Tally, 'passed' | 'failed'> & { total: number }; last_7d: Pick<Tally, 'passed' | 'failed'> & { total: number } };
  lastRun: { id: string; name: string; status: string; created_at: string; finished_at: string | null } | null;
}) {
  const { catalog, runs, results, lastRun } = input;
  const lc = catalog.by_lifecycle;
  const archived = (lc.archived || 0) + (lc.deprecated || 0);
  const live = catalog.live;
  return {
    total_cases: catalog.total,
    active_cases: live.total,
    archived_cases: archived,
    suspended_cases: catalog.suspended,
    draft_cases: (lc.draft || 0) + (lc.ready_for_review || 0),
    automated_cases: live.automated,
    manual_cases: live.total - live.automated,
    never_run_cases: live.not_run,
    passing_cases: live.passed,
    failing_cases: live.failed,
    other_cases: live.other,
    latest_pass_rate: passRate(live),
    runs_last_24h: runs.last_24h,
    runs_last_7d: runs.last_7d,
    runs_last_30d: runs.last_30d,
    runs_in_progress: runs.active,
    results_last_24h: results.last_24h.total,
    results_last_7d: results.last_7d.total,
    pass_rate_last_7d: passRate(results.last_7d),
    last_run: lastRun,
  };
}

/** A plain one-line summary of the application's state, for the top of the screen. */
export function headlineOf(name: string, k: ReturnType<typeof kpisOf>): string {
  if (!k.active_cases) return `${name} has no active test cases yet.`;
  const parts = [`${name} has ${k.active_cases} active test cases`];
  if (k.passing_cases + k.failing_cases) parts.push(`${k.passing_cases} pass and ${k.failing_cases} fail on their latest run (${k.latest_pass_rate}% pass rate)`);
  if (k.never_run_cases) parts.push(`${k.never_run_cases} have never run`);
  const last = k.last_run ? ` The last run, "${k.last_run.name}", ${k.last_run.status === 'running' ? 'is still running' : `ended ${k.last_run.status}`}.` : ' No run has been recorded yet.';
  return parts.join('; ') + '.' + last;
}

/** Trim a stored review to what the dashboard shows: verdict, headline, top findings and the suggestions. */
export function insightSummary(row: any) {
  if (!row) return null;
  const findings = Array.isArray(row.findings) ? row.findings : [];
  const suggestions = Array.isArray(row.suggestions) ? row.suggestions : [];
  return {
    id: row.id, version: row.version, status: row.status, analyst: row.analyst, model: row.model,
    trigger_source: row.trigger_source, created_at: row.created_at, completed_at: row.completed_at,
    headline: row.headline, verdict: row.verdict, kpis: row.kpis || null,
    findings: findings.slice(0, 5).map((f: any) => ({ severity: f.severity, area: f.area, title: f.title, recommendation: f.recommendation, case_keys: (f.case_keys || []).slice(0, 6) })),
    findings_total: findings.length,
    suggestions: suggestions.slice(0, 8).map((x: any) => ({ priority: x.priority, title: x.title, detail: x.detail, effort: x.effort })),
  };
}
