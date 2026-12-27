/**
 * Continuous quality review API (see apps/api/src/quality-review.ts and scripts/quality-loop.mjs).
 *
 *   GET  /api/v1/quality-reviews/candidates?environment=&thin=&target=&limit=   weakest passing cases first
 *        add mode=stability[&since_hours=24&min_runs=4] for the flaky cases instead (mixed results in the window, most unsteady first)
 *   GET  /api/v1/quality-reviews/stability-report?environment=&since_hours=&min_runs=   where the flakiness is, across every case
 *   POST /api/v1/quality-reviews/enqueue     {environment, thin?, target?, limit?, case_keys?, mode?: 'stability'}   → {queued:[{case_key,id}]}
 *   POST /api/v1/quality-reviews/:id/check   {stage:'proposal'|'final'}   mechanical gate on a rewrite
 *   POST /api/v1/quality-reviews/:id/revert  {reason}                      puts the case's ORIGINAL text back (only this case's text, so
 *                                                                          edits other proposals made to the same file stay)
 *
 * The proposals themselves are claimed, completed and applied through /api/v1/fix-proposals (the host fixer agent and
 * the existing apply path); nothing here writes a catalogue file except the revert.
 */
import type { FastifyInstance } from 'fastify';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { query } from '../db/client.js';
import { audit } from '../middleware/rbac.js';
import { findCaseSource } from './catalog-source.js';
import { enqueueQualityReview, enqueueStabilityReview, flakyCandidates, qualityCandidates, stabilityReport } from '../quality-review.js';
import { GOOD_ENOUGH, THIN, gateRewrite } from '../catalog/quality-score.js';
import { gateStability } from '../catalog/stability.js';
import { withFileLock } from '../catalog/file-edit.js';
import { REPO_ROOT, spawnReseed, withinCatalog } from './fix-proposals.js';

const num = (v: unknown, d: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d));

export async function qualityReviewRoutes(app: FastifyInstance) {
  app.get('/api/v1/quality-reviews/candidates', async (req, reply) => {
    const q = (req.query as any) || {};
    if (q.mode === 'stability') {
      const list = await flakyCandidates({ environment: String(q.environment || 'sand-bench-local'), sinceHours: num(q.since_hours, 24, 1, 336), minRuns: num(q.min_runs, 4, 2, 10), limit: num(q.limit, 50, 1, 500) });
      return reply.send({ data: list });
    }
    const list = await qualityCandidates({
      environment: String(q.environment || 'sand-bench-local'), thin: num(q.thin, THIN, 1, 20), target: num(q.target, GOOD_ENOUGH, 1, 101),
      limit: num(q.limit, 50, 1, 500),
    });
    return reply.send({ data: list });
  });

  app.get('/api/v1/quality-reviews/stability-report', async (req, reply) => {
    const q = (req.query as any) || {};
    return reply.send({ data: await stabilityReport({ environment: String(q.environment || 'sand-bench-local'), sinceHours: num(q.since_hours, 24, 1, 336), minRuns: num(q.min_runs, 4, 2, 10) }) });
  });

  app.post<{ Body: Record<string, any> }>('/api/v1/quality-reviews/enqueue', async (req, reply) => {
    const b = req.body || {};
    if (b.mode === 'stability') {
      const list = await flakyCandidates({ environment: String(b.environment || 'sand-bench-local'), sinceHours: num(b.since_hours, 24, 1, 336), minRuns: num(b.min_runs, 4, 2, 10), limit: 500 });
      const wanted = Array.isArray(b.case_keys) ? new Set(b.case_keys.map(String)) : null;
      const picked = (wanted ? list.candidates.filter((c) => wanted.has(c.case_key)) : list.candidates).slice(0, num(b.limit, 10, 1, 100));
      const queued: Array<{ case_key: string; id: string; score: number; focus: string }> = [];
      for (const c of picked) {
        const id = await enqueueStabilityReview(c);
        if (id) queued.push({ case_key: c.case_key, id, score: c.scorecard.score, focus: 'stability' });
      }
      return reply.send({ data: { queued, below_target: list.below_target, eligible: list.eligible } });
    }
    const thin = num(b.thin, THIN, 1, 20);
    const list = await qualityCandidates({
      environment: String(b.environment || 'sand-bench-local'), thin, target: num(b.target, GOOD_ENOUGH, 1, 101), limit: 500,
    });
    const wanted = Array.isArray(b.case_keys) ? new Set(b.case_keys.map(String)) : null;
    const picked = (wanted ? list.candidates.filter((c) => wanted.has(c.case_key)) : list.candidates).slice(0, num(b.limit, 10, 1, 100));
    const queued: Array<{ case_key: string; id: string; score: number; focus: string | null }> = [];
    for (const c of picked) {
      const id = await enqueueQualityReview(c, thin);
      if (id) queued.push({ case_key: c.case_key, id, score: c.scorecard.score, focus: c.scorecard.focus });
    }
    return reply.send({ data: { queued, below_target: list.below_target, eligible: list.eligible } });
  });

  app.post<{ Params: { id: string }; Body: Record<string, any> }>('/api/v1/quality-reviews/:id/check', async (req, reply) => {
    const { rows } = await query(`SELECT * FROM fix_proposals WHERE id::text = $1 AND rationale_inputs->>'source' = 'quality_review'`, [req.params.id]);
    const p = rows[0];
    if (!p) return reply.status(404).send({ error: 'Not a quality review proposal' });
    const stage = req.body?.stage === 'final' ? 'final' : 'proposal';
    const before = String(p.before_source || '');
    const after = stage === 'final' ? findCaseSource(p.case_key)?.text : String(p.after_source || '');
    if (!before || !after) return reply.status(409).send({ error: stage === 'final' ? 'The case source is no longer available' : 'The proposal has no rewrite yet' });
    const stats = { p50Ms: p.rationale_inputs?.p50_ms ?? null };
    const gate = p.rationale_inputs?.focus === 'stability'
      ? gateStability(before, after)
      : gateRewrite(before, after, stats, { thin: Number(p.rationale_inputs?.thin) || THIN });
    return reply.send({ data: { ok: gate.ok, reason: gate.reason ?? null, before_score: gate.before.score, after_score: gate.after.score, stage,
      before: gate.before.metrics, after: gate.after.metrics } });
  });

  app.post<{ Params: { id: string }; Body: { reason?: string } }>('/api/v1/quality-reviews/:id/revert', async (req, reply) => {
    const reason = String(req.body?.reason || 'Reverted by the quality loop').slice(0, 500);
    const { rows } = await query(
      `SELECT * FROM fix_proposals WHERE id::text = $1 AND rationale_inputs->>'source' = 'quality_review' AND status = 'applied'`, [req.params.id]);
    const p = rows[0];
    if (!p) return reply.status(409).send({ error: 'No applied quality review proposal with that id' });
    const abs = resolve(REPO_ROOT, String(p.source_file || ''));
    const cur = findCaseSource(p.case_key);
    if (!p.before_source || !cur || !withinCatalog(abs) || !existsSync(abs)) return reply.status(409).send({ error: 'The case source cannot be located' });
    const stale = cur.text !== p.before_source && await withFileLock(abs, async () => {
      const file = readFileSync(abs, 'utf8');
      if (!file.includes(cur.text)) return true;
      writeFileSync(abs, file.replace(cur.text, () => String(p.before_source)), 'utf8');
      spawnReseed();
      return false;
    });
    if (stale) return reply.status(409).send({ error: 'The case text in the file does not match what the engine indexed' });
    await query(`UPDATE fix_proposals SET status = 'rejected', reason = $2, completed_at = now(), updated_at = now() WHERE id = $1`, [p.id, reason]);
    await audit(req, 'fix.reverted', 'fix_proposal', p.id, { case_key: p.case_key, reason });
    return reply.send({ data: { id: p.id, status: 'rejected', reverted: true } });
  });
}
