/**
 * Continuous quality review of cases that already pass. See docs/superpowers/specs/2026-12-20-continuous-case-quality-design.md.
 *
 * This module picks the weakest passing cases (by the scorecard in catalog/quality-score.ts) and queues them for the host
 * fixer agent as `quality_review` proposals. The driver (scripts/quality-loop.mjs) applies a proposal, proves it with
 * repeat runs, and reverts it when it does not hold; the checks and the targeted revert are exposed by routes/quality-reviews.ts.
 */
import { query } from './db/client.js';
import { catalogCaseSourceKeys, findCaseSource } from './routes/catalog-source.js';
import { GOOD_ENOUGH, THIN, scoreSource, type Scorecard } from './catalog/quality-score.js';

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
  const keys = catalogCaseSourceKeys().filter((k) => !k.startsWith('SIT-'));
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
    const src = findCaseSource(row.key);
    if (!src || src.generated_from) continue;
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

