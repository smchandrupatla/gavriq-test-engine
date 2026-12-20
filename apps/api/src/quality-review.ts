/**
 * Continuous quality review of cases that already pass. See docs/superpowers/specs/2026-12-20-continuous-case-quality-design.md.
 *
 * This module picks the weakest passing cases (by the scorecard in catalog/quality-score.ts) and queues them for the host
 * fixer agent as `quality_review` proposals. The driver (scripts/quality-loop.mjs) applies a proposal, proves it with
 * repeat runs, and reverts it when it does not hold; the checks and the targeted revert are exposed by routes/quality-reviews.ts.
 */
import { query } from './db/client.js';
import { catalogLiterals } from './routes/catalog-source.js';
import { GOOD_ENOUGH, THIN, scoreSource, type Scorecard } from './catalog/quality-score.js';
import { MIN_RUNS, buildReport, isFlaky, summariseRuns, type ReportRow, type RunRow, type StabilityReport, type StabilitySummary } from './catalog/stability.js';

export interface QualityCandidate {
  case_key: string;
  source_file: string;
  version: number | null;
  p50_ms: number | null;
  scorecard: Scorecard;
}

export interface CandidateOptions {
  environment: string;
  /** Checkpoint depth expected at this round (3, then 5, then 7). */
  thin?: number;
  /** Cases scoring below this are candidates. */
  target?: number;
  limit?: number;
  /** A case reviewed at this depth or deeper within this many days is left alone. */
  gapDays?: number;
}

/** Passing, active, catalogue-sourced cases below the target, weakest first. SIT mirror cases and generated families are out of scope. */
export interface CandidateList { eligible: number; below_target: number; candidates: QualityCandidate[] }

export async function qualityCandidates(opts: CandidateOptions): Promise<CandidateList> {
  const thin = opts.thin ?? THIN, target = opts.target ?? GOOD_ENOUGH, limit = Math.max(1, Math.min(500, opts.limit ?? 50));
  const gapDays = Math.max(1, opts.gapDays ?? 14);
  const literals = catalogLiterals();
  const keys = [...literals.keys()].filter((k) => !k.startsWith('SIT-'));
  if (!keys.length) return { eligible: 0, below_target: 0, candidates: [] };

  const status = await query<{ key: string; version: number | null }>(
    `SELECT tc.key, tc.version FROM test_cases tc
      WHERE tc.key = ANY($1::text[]) AND tc.lifecycle NOT IN ('archived','deprecated')
        AND tc.suspended_at IS NULL AND tc.false_positive_at IS NULL
        AND coalesce((SELECT r.status::text FROM execution_results r JOIN executions e ON e.id = r.execution_id
                        JOIN environments v ON v.id = e.environment_id
                       WHERE r.test_case_id = tc.id AND v.key = $2 AND r.status::text NOT IN ('queued','running','cancelled','skipped')
                       ORDER BY r.created_at DESC LIMIT 1), '') = 'passed'
        AND NOT EXISTS (SELECT 1 FROM fix_proposals p WHERE p.case_key = tc.key AND p.status IN ('pending','claimed'))
        AND NOT EXISTS (SELECT 1 FROM fix_proposals p WHERE p.case_key = tc.key AND p.rationale_inputs->>'source' = 'quality_review'
                          AND p.status IN ('applied','no_change','rejected')
                          AND coalesce((p.rationale_inputs->>'thin')::int, 0) >= $3
                          AND p.created_at > now() - ($4::int * interval '1 day'))`,
    [keys, opts.environment, thin, gapDays]
  );
  if (!status.rows.length) return { eligible: 0, below_target: 0, candidates: [] };
  const eligible = status.rows.map((r) => r.key);

  const timing = await query<{ key: string; p50: number | null }>(
    `SELECT tc.key, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (r.finished_at - r.started_at)) * 1000) AS p50
       FROM (SELECT r.*, row_number() OVER (PARTITION BY r.test_case_id ORDER BY r.created_at DESC) rn
               FROM execution_results r WHERE r.finished_at IS NOT NULL AND r.started_at IS NOT NULL) r
       JOIN test_cases tc ON tc.id = r.test_case_id
      WHERE r.rn <= 10 AND tc.key = ANY($1::text[]) GROUP BY tc.key`,
    [eligible]
  );
  const p50 = new Map(timing.rows.map((r) => [r.key, r.p50 == null ? null : Number(r.p50)]));

  const out: QualityCandidate[] = [];
  for (const row of status.rows) {
    const src = literals.get(row.key);
    if (!src) continue;
    const card = scoreSource(src.text, { p50Ms: p50.get(row.key) ?? null }, { thin });
    if (card.score >= target || !card.focus) continue;
    out.push({ case_key: row.key, source_file: src.file, version: row.version, p50_ms: p50.get(row.key) ?? null, scorecard: card });
  }
  out.sort((a, b) => a.scorecard.score - b.scorecard.score || a.case_key.localeCompare(b.case_key));
  return { eligible: status.rows.length, below_target: out.length, candidates: out.slice(0, limit) };
}

/** Queue one case for review at this depth; null when the case already has a proposal in flight. */
export async function enqueueQualityReview(c: QualityCandidate, thin: number): Promise<string | null> {
  const runId = `quality-review-${new Date().toISOString().slice(0, 10)}`;
  const inserted = await query<{ id: string }>(
    `INSERT INTO fix_proposals (run_id, attempt, case_key, source_file, signature, rationale_inputs)
     VALUES ($1, 0, $2, $3, $4, $5::jsonb)
     ON CONFLICT (case_key) WHERE status IN ('pending','claimed') DO NOTHING
     RETURNING id`,
    [runId, c.case_key, c.source_file, `quality:${c.case_key}:${c.version ?? 0}:${thin}`, JSON.stringify({
      source: 'quality_review', case_version: c.version, thin, focus: c.scorecard.focus, score: c.scorecard.score,
      reasons: c.scorecard.reasons, metrics: c.scorecard.metrics, p50_ms: c.p50_ms,
    })]
  );
  return inserted.rows[0]?.id ?? null;
}


// ---- flaky cases (the stability step) ----

/** A case that passes on some runs and fails on others, with the evidence the fixer agent is shown. */
export interface FlakyCandidate {
  case_key: string;
  source_file: string;
  version: number | null;
  p50_ms: number | null;
  scorecard: Scorecard;
  flaky: StabilitySummary;
}

export interface FlakyOptions {
  environment: string;
  /** Only results from this many hours back count: failures from an overloaded spell that has since been fixed are not flakiness. */
  sinceHours?: number;
  minRuns?: number;
  limit?: number;
  /** A case reviewed for stability within this many days is left alone, so a case with nothing to fix is not asked about again at once. */
  gapDays?: number;
}

export interface FlakyList { window_hours: number; eligible: number; below_target: number; candidates: FlakyCandidate[] }

const RESULT_STATES = "'passed','failed','timed_out'";

/**
 * Catalogue cases whose last results (inside the window, newest ten) are mixed, most unsteady first. Only cases with a source literal
 * can be rewritten one by one, so SIT mirrors and the generated screen cases are not listed here (stabilityReport covers them).
 * Results older than a case's last stability review are not counted again.
 */
export async function flakyCandidates(opts: FlakyOptions): Promise<FlakyList> {
  const hours = Math.max(1, Math.min(24 * 14, Math.round(opts.sinceHours ?? 24))), minRuns = Math.max(2, opts.minRuns ?? MIN_RUNS);
  const limit = Math.max(1, Math.min(500, opts.limit ?? 50)), gapDays = Math.max(1, opts.gapDays ?? 2);
  const literals = catalogLiterals();
  const keys = [...literals.keys()].filter((k) => !k.startsWith('SIT-'));
  if (!keys.length) return { window_hours: hours, eligible: 0, below_target: 0, candidates: [] };
  const res = await query<{ key: string; version: number | null; status: string; message: string | null; ms: number | null }>(
    `SELECT t.key, t.version, t.status, t.message, t.ms FROM (
        SELECT tc.key, tc.version, r.status::text AS status, left(r.message, 400) AS message,
               extract(epoch FROM (r.finished_at - r.started_at)) * 1000 AS ms,
               row_number() OVER (PARTITION BY r.test_case_id ORDER BY r.created_at DESC) AS rn
          FROM execution_results r
          JOIN executions e ON e.id = r.execution_id
          JOIN environments v ON v.id = e.environment_id
          JOIN test_cases tc ON tc.id = r.test_case_id
          LEFT JOIN (SELECT case_key, max(coalesce(completed_at, updated_at, created_at)) AS at FROM fix_proposals
                      WHERE rationale_inputs->>'source' = 'quality_review' AND rationale_inputs->>'focus' = 'stability'
                        AND status IN ('applied','no_change','rejected') GROUP BY case_key) rv ON rv.case_key = tc.key
         WHERE tc.key = ANY($1::text[]) AND v.key = $2 AND tc.lifecycle NOT IN ('archived','deprecated')
           AND tc.suspended_at IS NULL AND tc.false_positive_at IS NULL
           AND r.status::text IN (${RESULT_STATES})
           AND r.created_at > now() - ($3::int * interval '1 hour')
           AND r.created_at > coalesce(rv.at, '-infinity'::timestamptz)
           AND (rv.at IS NULL OR rv.at < now() - ($4::int * interval '1 day'))
           AND NOT EXISTS (SELECT 1 FROM fix_proposals p WHERE p.case_key = tc.key
                            AND (p.status IN ('pending','claimed') OR (p.status = 'applied' AND p.updated_at > now() - interval '120 minutes')))
      ) t WHERE t.rn <= 10`,
    [keys, opts.environment, hours, gapDays]
  );
  const byKey = new Map<string, { version: number | null; rows: RunRow[] }>();
  for (const r of res.rows) {
    const e = byKey.get(r.key) ?? { version: r.version, rows: [] };
    e.rows.push({ status: r.status, message: r.message, ms: r.ms == null ? null : Number(r.ms) });
    byKey.set(r.key, e);
  }
  const eligible = byKey.size, out: FlakyCandidate[] = [];
  for (const [key, e] of byKey) {
    const summary = summariseRuns(e.rows);
    if (!isFlaky(summary, minRuns)) continue;
    const src = literals.get(key);
    if (!src) continue;
    out.push({ case_key: key, source_file: src.file, version: e.version, p50_ms: summary.p50PassMs, scorecard: scoreSource(src.text, { p50Ms: summary.p50PassMs }), flaky: summary });
  }
  out.sort((a, b) => b.flaky.failRate - a.flaky.failRate || b.flaky.failed - a.flaky.failed || a.case_key.localeCompare(b.case_key));
  return { window_hours: hours, eligible, below_target: out.length, candidates: out.slice(0, limit) };
}

/** Queue one flaky case for the fixer agent; null when the case already has a proposal in flight. */
export async function enqueueStabilityReview(c: FlakyCandidate): Promise<string | null> {
  const runId = `stability-review-${new Date().toISOString().slice(0, 10)}`;
  const inserted = await query<{ id: string }>(
    `INSERT INTO fix_proposals (run_id, attempt, case_key, source_file, signature, rationale_inputs)
     VALUES ($1, 0, $2, $3, $4, $5::jsonb)
     ON CONFLICT (case_key) WHERE status IN ('pending','claimed') DO NOTHING
     RETURNING id`,
    [runId, c.case_key, c.source_file, `stability:${c.case_key}:${c.version ?? 0}:${new Date().toISOString().slice(0, 13)}`, JSON.stringify({
      source: 'quality_review', case_version: c.version, thin: 0, focus: 'stability', score: c.scorecard.score,
      reasons: c.flaky.signatures.slice(0, 3).map((g) => `${g.count} failure(s) of kind ${g.kind}`), metrics: c.scorecard.metrics, p50_ms: c.p50_ms,
      flaky: { ...c.flaky, signatures: c.flaky.signatures.slice(0, 5) },
    })]
  );
  return inserted.rows[0]?.id ?? null;
}

/** Where the flakiness is, across ALL cases (SIT mirrors and generated screens included), so a cause shared by hundreds of cases shows up as one line. */
export async function stabilityReport(opts: { environment: string; sinceHours?: number; minRuns?: number }): Promise<StabilityReport & { window_hours: number }> {
  const hours = Math.max(1, Math.min(24 * 14, Math.round(opts.sinceHours ?? 24)));
  const res = await query<{ key: string; status: string; message: string | null }>(
    `SELECT t.key, t.status, t.message FROM (
        SELECT tc.key, r.status::text AS status, CASE WHEN r.status::text = 'passed' THEN NULL ELSE left(r.message, 400) END AS message,
               row_number() OVER (PARTITION BY r.test_case_id ORDER BY r.created_at DESC) AS rn
          FROM execution_results r
          JOIN executions e ON e.id = r.execution_id
          JOIN environments v ON v.id = e.environment_id
          JOIN test_cases tc ON tc.id = r.test_case_id
         WHERE v.key = $1 AND tc.lifecycle NOT IN ('archived','deprecated') AND r.status::text IN (${RESULT_STATES})
           AND r.created_at > now() - ($2::int * interval '1 hour')
      ) t WHERE t.rn <= 10`,
    [opts.environment, hours]
  );
  const rows: ReportRow[] = res.rows.map((r) => ({ key: r.key, status: r.status, message: r.message }));
  return { window_hours: hours, ...buildReport(rows, opts.minRuns ?? MIN_RUNS) };
}
