/**
 * AI test-case fixer API — see apps/api/src/run-fix-loop.ts (awaiting_patch
 * phase) for how the auto-fix loop enqueues these, and apps/fixer-agent for
 * the off-engine process that claims them.
 *
 * For the console:
 *   GET  /api/v1/fix-proposals[?run_id=&case_key=&limit=]
 *   GET  /api/v1/fix-proposals/:id
 *   POST /api/v1/fix-proposals/:id/apply     {approver}                  manual apply (propose mode)
 *   POST /api/v1/fix-proposals/:id/reject    {reason}                     operator rejection
 *
 * For the fixer-agent (apps/fixer-agent):
 *   POST /api/v1/fix-proposals/claim         {agent_id} → 200 {data} | 204
 *   POST /api/v1/fix-proposals/:id/progress  {log}
 *   POST /api/v1/fix-proposals/:id/complete  {status, diff, before_source,
 *                                             after_source, rationale,
 *                                             rationale_inputs, classification,
 *                                             signature, commit_sha?}
 *
 * The complete handler is where the engine actually touches the catalog
 * filesystem: when the agent posts a test-side patch, the handler writes it to
 * disk under apps/api/src/catalog/ (the bind-mounted path), reseeds, and
 * transitions the loop out of awaiting_patch so the pending rerun fires. When
 * the agent posts classification='prod_defect', nothing is written — the
 * existing defect pipeline has already filed the defect on the failing
 * execution; the loop parks.
 */
import type { FastifyInstance } from 'fastify';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { query } from '../db/client.js';
import { createReseedQueue } from '../reseed-queue.js';
import { audit } from '../middleware/rbac.js';
import { fixerMode, recordFixAction, resumeAfterPatch, setCaseAside } from '../run-fix-loop.js';
import { findCaseSource } from './catalog-source.js';
import { checkCaseLiteral } from '../catalog/literal-check.js';
import { editCatalogFile } from '../catalog/file-edit.js';
import { changesOnlyNotes, EMPTY_ANSWERS_BEFORE_SET_ASIDE } from '../fix-patch-kind.js';
import { authorize, blocked, modelGuidance } from '../gpw-context.js';

/** Resolve the original case and review from the database. Neither a caller's
 * rationale nor an operator click can override a revoked application grant. */
async function proposalPolicy(proposal:any,action:'propose'|'apply') {
  if (!String(proposal.run_id).startsWith('gpw-') && proposal.rationale_inputs?.source!=='gpw') return null;
  const origin=proposal.rationale_inputs;
  const {rows}=await query(
    `SELECT a.key,g.context_revision,EXISTS(SELECT 1 FROM gpw_stored_evidence ev WHERE ev.execution_result_id=er.id) AS has_evidence
     FROM gpw_reviews g JOIN execution_results er ON er.id=g.result_id
     JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
     WHERE g.result_id::text=$1 AND tc.key=$2 AND g.finished_at IS NOT NULL`,[origin?.result_id,proposal.case_key]);
  const row=rows[0];
  if (!row || row.key!==origin.application || origin.revision!==row.context_revision ||
      proposal.run_id!=='gpw-'+origin.result_id) return blocked('The original GPW assessment is missing or stale.');
  const decision=await authorize(row.key,action,row.context_revision);
  if (decision.ok && decision.context.require_evidence && !row.has_evidence) return blocked('Application requires evidence for a change.');
  return decision;
}

/** Proposals that wait for approval instead of being written at once: reviews of cases that pass, and GPW reviews. */
const REVIEW_SOURCES = ['periodic_review', 'quality_review', 'gpw'];

export const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../../../..');
const CATALOG_DIR = resolve(REPO_ROOT, 'apps/api/src/catalog');

/** Reject any attempted write outside the catalog directory. The agent is on
 *  the host and could point source_file anywhere; the engine refuses. */
export function withinCatalog(absPath: string): boolean {
  const norm = resolve(absPath);
  return norm.startsWith(CATALOG_DIR + '\\') || norm.startsWith(CATALOG_DIR + '/');
}

async function fixerDiffCap(): Promise<number> {
  try {
    const { rows } = await query<{ n: string }>(`SELECT fixer_agent_diff_cap_lines AS n FROM settings WHERE id = true`);
    const n = Number(rows[0]?.n);
    return Number.isInteger(n) && n > 0 ? n : 400;
  } catch {
    return 400;
  }
}

/**
 * A fix loop asked about a case and the answer changed nothing. After EMPTY_ANSWERS_BEFORE_SET_ASIDE such answers in
 * the same loop, the case is set aside with the fixer's last explanation, so the loop stops asking (and starting a
 * new fixer session) about a case no change to its own entry can fix. Returns true when the case was set aside.
 */
async function setAsideAfterEmptyAnswers(proposal: any, why: string): Promise<boolean> {
  if (REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) return false;
  const { rows } = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM fix_proposals WHERE run_id = $1 AND case_key = $2 AND status = 'no_change'`,
    [proposal.run_id, proposal.case_key]
  );
  const n = rows[0]?.n || 0;
  if (n < EMPTY_ANSWERS_BEFORE_SET_ASIDE) return false;
  await setCaseAside(proposal.run_id, proposal.case_key, 'no_fix',
    `${proposal.case_key}: the fixer answered ${n} times without changing the case; set aside. ${why}`.slice(0, 500));
  return true;
}

export async function fixProposalRoutes(app: FastifyInstance) {
  app.get('/api/v1/fix-proposals', async (req, reply) => {
    const q = (req.query as any) || {};
    const params: unknown[] = [];
    const where: string[] = [];
    if (q.run_id) { params.push(q.run_id); where.push(`run_id = $${params.length}`); }
    if (q.case_key) { params.push(q.case_key); where.push(`case_key = $${params.length}`); }
    const limit = Math.min(500, Math.max(1, Number(q.limit) || 100));
    params.push(limit);
    const { rows } = await query(
      `SELECT * FROM fix_proposals ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return reply.send({ data: rows });
  });

  app.get<{ Params: { id: string } }>('/api/v1/fix-proposals/:id', async (req, reply) => {
    const { rows } = await query(`SELECT * FROM fix_proposals WHERE id::text = $1`, [req.params.id]);
    if (!rows[0]) return reply.status(404).send({ error: 'Fix proposal not found', id: req.params.id });
    return reply.send({ data: rows[0] });
  });

  // --- Agent-facing endpoints -------------------------------------------

  app.post<{ Body: Record<string, unknown> }>('/api/v1/fix-proposals/claim', async (req, reply) => {
    const agentId = typeof req.body?.agent_id === 'string' && req.body.agent_id ? req.body.agent_id : 'fixer-agent';
    // A claim whose agent stopped before finishing (restarted, crashed, killed) would hold the case's
    // one pending/claimed slot for ever, and every later proposal for that case would be skipped. The agent's
    // own time limit is a few minutes, so a claim this old has no live agent behind it.
    await query(
      `UPDATE fix_proposals SET status = 'failed', reason = 'Claim abandoned: the agent that held it stopped before finishing',
              completed_at = now(), updated_at = now()
        WHERE status = 'claimed' AND claimed_at < now() - interval '30 minutes'`
    );
    // SKIP LOCKED + the fix_proposals_pending_per_case unique index together
    // guarantee at most one agent claims a given case at a time, even if two
    // agents poll on the same tick.
    const { rows } = await query(
      `WITH next AS (
         SELECT id FROM fix_proposals
          WHERE status = 'pending' AND after_source IS NULL
          ORDER BY (coalesce(rationale_inputs->>'source', '') IN ('periodic_review', 'quality_review')), created_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
       )
       UPDATE fix_proposals p SET status = 'claimed', agent_id = $1, claimed_at = now(), updated_at = now()
       FROM next WHERE p.id = next.id
       RETURNING p.*`,
      [agentId]
    );
    const proposal = rows[0];
    if (!proposal) return reply.status(204).send();

    const decision=await proposalPolicy(proposal,'propose');
    if (decision && !decision.ok) {
      await query("UPDATE fix_proposals SET status='rejected',reason=$2,completed_at=now() WHERE id=$1 AND status='claimed'",[proposal.id,decision.error]);
      return reply.status(403).send(decision);
    }
    // Attach everything the agent needs to make a decision in one response:
    //   - the current CaseDef source literal (from catalog-source.ts)
    //   - the originating run's failing-result summary (message, classification,
    //     evidence keys) for the tracked case
    const src = findCaseSource(proposal.case_key);
    const { rows: results } = await query(
      `SELECT er.status, er.message, er.classification, er.remarks, er.started_at, er.finished_at,
              tc.key AS case_key, tc.name AS case_name, tc.test_type::text AS test_type
         FROM execution_results er
         JOIN test_cases tc ON tc.id = er.test_case_id
         JOIN executions e ON e.id = er.execution_id
        WHERE coalesce(e.metadata->>'run_group',e.id::text) = $1 AND tc.key = $2
          AND ($3::text IS NULL OR er.id::text=$3)
        ORDER BY er.finished_at DESC NULLS LAST
        LIMIT 1`,
      [proposal.rationale_inputs?.run_id ?? proposal.run_id, proposal.case_key, proposal.rationale_inputs?.result_id ?? null]
    );
    const { rows: evidenceRows } = await query(
      `SELECT ev.evidence_type, ev.storage_key, ev.content_type, ev.size_bytes, ev.metadata
         FROM evidence ev
         JOIN execution_results er ON er.id = ev.execution_result_id
         JOIN executions e ON e.id = er.execution_id
         JOIN test_cases tc ON tc.id = er.test_case_id
        WHERE coalesce(e.metadata->>'run_group',e.id::text) = $1 AND tc.key = $2
          AND ($3::text IS NULL OR er.id::text=$3)
        ORDER BY ev.id DESC LIMIT 10`,
      [proposal.rationale_inputs?.run_id ?? proposal.run_id, proposal.case_key, proposal.rationale_inputs?.result_id ?? null]
    );
    return reply.send({
      data: {
        ...proposal,
        source: src,
        failure: results[0] || null,
        evidence: evidenceRows,
        guidance: {
          source_of_truth: 'production',
          ...(decision?.ok ? {application_rules:modelGuidance(decision.context)} : {}),
          max_diff_lines: await fixerDiffCap(),
          atomic_rule: 'Preserve independence, cleanup, pool-based identity, baseline round-trip. See .github/skills/test-case-lifecycle/SKILL.md.',
        },
      },
    });
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/fix-proposals/:id/progress',
    async (req, reply) => {
      const log = typeof req.body?.log === 'string' ? req.body.log.slice(0, 16 * 1024) : null;
      const { rows } = await query(
        `UPDATE fix_proposals SET rationale = COALESCE($2, rationale), updated_at = now()
          WHERE id::text = $1 AND status = 'claimed' RETURNING id, status`,
        [req.params.id, log]
      );
      if (!rows[0]) return reply.status(404).send({ error: 'No claimed proposal with that id' });
      return reply.send({ data: rows[0] });
    }
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/fix-proposals/:id/complete',
    async (req, reply) => {
      const b = req.body || {};
      const status = typeof b.status === 'string' ? b.status : '';
      const classification = typeof b.classification === 'string' ? b.classification : 'unknown';
      if (!['applied', 'rejected', 'failed', 'no_change'].includes(status)) {
        return reply.status(400).send({ error: 'status must be applied | rejected | failed | no_change' });
      }
      // Pull the row + lock it so a second concurrent complete call is rejected cleanly.
      const { rows } = await query(
        `SELECT * FROM fix_proposals WHERE id::text = $1 AND status = 'claimed' FOR UPDATE`,
        [req.params.id]
      );
      const proposal = rows[0];
      if (!proposal) return reply.status(404).send({ error: 'No claimed proposal with that id' });

      const decision=await proposalPolicy(proposal,'propose');
      if (decision && !decision.ok) {
        await query("UPDATE fix_proposals SET status='rejected',reason=$2,completed_at=now() WHERE id=$1 AND status='claimed'",[proposal.id,decision.error]);
        return reply.status(403).send(decision);
      }
      // A review of a case that passes never marks it a false positive or a production defect: that answer is just "no change".
      if (REVIEW_SOURCES.includes(proposal.rationale_inputs?.source) && ['false_positive','prod_defect'].includes(classification)) {
        await query(
          `UPDATE fix_proposals SET status='no_change', classification=$2, rationale=$3,
            completed_at=now(), updated_at=now() WHERE id=$1`,
          [proposal.id,classification,String(b.rationale || b.reason || '').slice(0,8000)]
        );
        return reply.send({data:{id:proposal.id,status:'no_change',classification}});
      }
      if (status === 'no_change' && classification !== 'false_positive') {
        await query(
          `UPDATE fix_proposals SET status = 'no_change', classification = 'no_change', rationale = $2,
             reason = 'No change recommended', completed_at = now(), updated_at = now() WHERE id = $1`,
          [proposal.id, String(b.rationale || '').slice(0, 8000)]
        );
        const setAside = await setAsideAfterEmptyAnswers(proposal, String(b.rationale || '').slice(0, 300));
        return reply.send({ data: { id: proposal.id, status: 'no_change', ...(setAside ? { set_aside: true } : {}) } });
      }

      // Case 0: the agent judged the failure a false positive — the application (baseline) is right and the case
      // is right; the run misfired. Mark the case, say why, and let the loop go on without it.
      if (classification === 'false_positive') {
        const why = String(b.rationale || b.reason || 'Marked a false positive by the fixer agent').slice(0, 2000);
        await query(
          `UPDATE test_cases SET false_positive_at = now(), false_positive_reason = $2, false_positive_by = $3 WHERE key = $1`,
          [proposal.case_key, why, String(proposal.agent_id || 'fixer-agent')]
        );
        await query(
          `UPDATE fix_proposals SET status = 'no_change', classification = 'false_positive', rationale = $2,
             reason = 'Marked a false positive', completed_at = now(), updated_at = now() WHERE id = $1`,
          [proposal.id, why]
        );
        await setCaseAside(proposal.run_id, proposal.case_key, 'false_positive', `${proposal.case_key} marked a false positive: ${why.slice(0, 200)}`);
        await audit(req, 'fix.false_positive', 'fix_proposal', proposal.id, { case_key: proposal.case_key });
        return reply.send({ data: { id: proposal.id, status: 'no_change', false_positive: true } });
      }

      // Case 1: agent concluded this is a prod defect. Nothing to patch; the
      // defect pipeline has already filed it on the failing execution. Park
      // the loop and move on.
      if (classification === 'prod_defect') {
        await query(
          `UPDATE fix_proposals SET status = 'rejected', classification = $2, rationale = $3,
                                     rationale_inputs = $4::jsonb, reason = $5,
                                     completed_at = now(), updated_at = now()
            WHERE id = $1`,
          [
            proposal.id,
            classification,
            String(b.rationale || '').slice(0, 8000),
            JSON.stringify(b.rationale_inputs || {}),
            `Fixer classified this as a production defect; filed via the defect pipeline. Loop parked.`,
          ]
        );
        // One production defect must not stop the loop for every other case: set this one aside, keep going.
        await setCaseAside(proposal.run_id, proposal.case_key, 'prod_defect', `Prod defect for ${proposal.case_key} — see defect log; the other cases keep being fixed.`);
        await audit(req, 'fix.prod_defect', 'fix_proposal', proposal.id, { case_key: proposal.case_key });
        return reply.send({ data: { id: proposal.id, status: 'rejected', parked: true } });
      }

      // Case 2: agent gave up (rejected / failed). No file write; the loop
      // falls through to the existing redeploy+rerun path on the next tick.
      if (status === 'rejected' || status === 'failed') {
        await query(
          `UPDATE fix_proposals SET status = $2, classification = $3, rationale = $4,
                                     rationale_inputs = $5::jsonb, reason = $6,
                                     completed_at = now(), updated_at = now()
            WHERE id = $1`,
          [proposal.id, status, classification, String(b.rationale || '').slice(0, 8000),
           JSON.stringify(b.rationale_inputs || {}), String(b.reason || '').slice(0, 500)]
        );
        if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) {
          await recordFixAction(proposal.run_id, 'rerun', `Fixer could not patch ${proposal.case_key}; falling back to redeploy+rerun.`, { case_key: proposal.case_key, agent_status: status });
          await resumeAfterPatch(proposal.run_id, 'rejected');
        }
        return reply.send({ data: { id: proposal.id, status } });
      }

      // Case 3: agent produced a patch to apply. Validate + write.
      const after = typeof b.after_source === 'string' ? b.after_source : '';
      const before = typeof b.before_source === 'string' ? b.before_source : '';
      if (!after || !before) return reply.status(400).send({ error: 'before_source and after_source are required when status=applied' });
      // Whatever the agent wrapped around the literal (prose, a code fence, a second object) must not reach a catalogue file.
      const literalError = checkCaseLiteral(after, findCaseSource(proposal.case_key)?.generated_from ? 'page-row' : 'case');
      if (literalError) {
        await markRejected(proposal.id, `Refused the replacement: ${literalError}`, b);
        if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(422).send({ error: `The replacement is not a clean case definition: ${literalError}` });
      }
      // An answer that rewrites only the case's notes changes nothing the case does: it is "no change", not a fix
      // applied, so the case is not run again on the strength of it.
      if (changesOnlyNotes(before, after)) {
        await query(
          `UPDATE fix_proposals SET status = 'no_change', classification = 'no_change', rationale = $2,
             reason = 'The answer changed only notes; nothing was applied', completed_at = now(), updated_at = now() WHERE id = $1`,
          [proposal.id, String(b.rationale || '').slice(0, 8000)]
        );
        const setAside = await setAsideAfterEmptyAnswers(proposal, String(b.rationale || '').slice(0, 300));
        if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.send({ data: { id: proposal.id, status: 'no_change', notes_only: true, ...(setAside ? { set_aside: true } : {}) } });
      }

      const diffCap = await fixerDiffCap();
      if (typeof b.diff === 'string' && b.diff.split('\n').length > diffCap) {
        await markRejected(proposal.id, 'Diff exceeds configured cap', b);
        if (proposal.rationale_inputs?.source !== 'gpw') await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(413).send({ error: `Diff exceeds fixer_agent_diff_cap_lines (${diffCap})` });
      }

      // Periodic quality reviews and the configured propose mode always stop
      // here. Only the explicit operator Apply action writes the source file.
      if (REVIEW_SOURCES.includes(proposal.rationale_inputs?.source) || await fixerMode() === 'propose') {
        await query(
          `UPDATE fix_proposals SET status = 'pending', classification = $2, rationale = $3,
             rationale_inputs = $4::jsonb, before_source = $5, after_source = $6, diff = $7,
             signature = COALESCE($8, signature), reason = 'Waiting for operator approval', agent_id = $9,
             updated_at = now()
           WHERE id = $1`,
          [proposal.id, classification, String(b.rationale || '').slice(0, 8000),
           JSON.stringify(proposal.rationale_inputs?.source === 'gpw' ? proposal.rationale_inputs : b.rationale_inputs || proposal.rationale_inputs || {}), before, after,
           typeof b.diff === 'string' ? b.diff.slice(0, 64 * 1024) : null,
           typeof b.signature === 'string' ? b.signature.slice(0, 128) : null,
           proposal.agent_id]
        );
        return reply.send({ data: { id: proposal.id, status: 'pending', approval_required: true } });
      }

      // Resolve the absolute file path from source_file. The agent reports a
      // repo-relative path like `apps/api/src/catalog/<file>.ts`; refuse
      // anything that resolves outside the catalog directory.
      const absFile = resolve(REPO_ROOT, proposal.source_file);
      if (!withinCatalog(absFile) || !existsSync(absFile)) {
        await markRejected(proposal.id, `Refused source_file ${proposal.source_file}`, b);
        await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(400).send({ error: 'source_file must resolve inside apps/api/src/catalog/' });
      }

      if (!readFileSync(absFile, 'utf8').includes(before)) {
        await markRejected(proposal.id, 'before_source not found in current file (stale patch?)', b);
        await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(409).send({ error: 'before_source does not match the current file contents' });
      }
      // Written under the file's lock, and marked applied only once the write is on disk (catalog/file-edit.ts).
      let refused: string | null;
      try {
        refused = await editCatalogFile(absFile, before, after, () => query(
          `UPDATE fix_proposals SET
             status = 'applied', classification = $2, rationale = $3, rationale_inputs = $4::jsonb,
             before_source = $5, after_source = $6, diff = $7, signature = COALESCE($8, signature), commit_sha = $9,
             completed_at = now(), updated_at = now()
           WHERE id = $1`,
          [
            proposal.id,
            classification,
            String(b.rationale || '').slice(0, 8000),
            JSON.stringify(b.rationale_inputs || {}),
            before,
            after,
            typeof b.diff === 'string' ? b.diff.slice(0, 64 * 1024) : null,
            typeof b.signature === 'string' ? b.signature.slice(0, 128) : null,
            typeof b.commit_sha === 'string' ? b.commit_sha.slice(0, 64) : null,
          ]
        ));
      } catch (err) {
        await markRejected(proposal.id, `Write failed: ${(err as Error).message}`, b);
        await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(500).send({ error: 'Could not write catalog file', detail: (err as Error).message });
      }
      if (refused) {
        await markRejected(proposal.id, `Refused the replacement: ${refused}`, b);
        if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) await resumeAfterPatch(proposal.run_id, 'rejected');
        return reply.status(422).send({ error: `The replacement cannot be written: ${refused}` });
      }

      // Reseed via the same tsx subprocess as /api/v1/ops/seed-sandbench. We
      // do not block the request on it finishing — reseeds take a few seconds
      // and the run-fix-loop tick will requeue the rerun as soon as the loop
      // phase moves out of awaiting_patch (which we do synchronously below).
      spawnReseed();

      await recordFixAction(
        proposal.run_id,
        'rerun',
        `Fixer patched ${proposal.case_key} in ${proposal.source_file}; reseeded and resuming.`,
        { case_key: proposal.case_key, classification, fix_proposal_id: proposal.id }
      );
      await resumeAfterPatch(proposal.run_id, 'applied');
      await audit(req, 'fix.applied', 'fix_proposal', proposal.id, { case_key: proposal.case_key, source_file: proposal.source_file, classification });

      return reply.send({ data: { id: proposal.id, status: 'applied', source_file: proposal.source_file } });
    }
  );

  app.post<{ Params: { id: string } }>('/api/v1/fix-proposals/:id/apply', async (req, reply) => {
    const { rows } = await query(
      `UPDATE fix_proposals SET status = 'claimed', updated_at = now()
       WHERE id::text = $1 AND status = 'pending' AND after_source IS NOT NULL
       RETURNING *`,
      [req.params.id]
    );
    const proposal = rows[0];
    if (!proposal) return reply.status(409).send({ error: 'Proposal is no longer pending or has no patch to apply' });
    const decision=await proposalPolicy(proposal,'apply');
    if (decision && !decision.ok) {
      await query("UPDATE fix_proposals SET status='pending',reason=$2 WHERE id=$1",[proposal.id,decision.error]);
      return reply.status(403).send(decision);
    }
    const absFile = proposal.source_file ? resolve(REPO_ROOT, proposal.source_file) : '';
    if (!absFile || !withinCatalog(absFile) || !existsSync(absFile)) {
      await query(`UPDATE fix_proposals SET status = 'pending', reason = $2 WHERE id = $1`, [proposal.id, 'Catalog source is no longer available']);
      return reply.status(400).send({ error: 'Proposal source must resolve inside apps/api/src/catalog/' });
    }
    const before = String(proposal.before_source || '');
    const after = String(proposal.after_source || '');
    if (!before || !after) {
      await query(`UPDATE fix_proposals SET status = 'pending', reason = $2 WHERE id = $1`, [proposal.id, 'Proposal has no complete patch']);
      return reply.status(400).send({ error: 'Proposal is missing before_source or after_source' });
    }
    const literalError = checkCaseLiteral(after, findCaseSource(proposal.case_key)?.generated_from ? 'page-row' : 'case');
    if (literalError) {
      await query(`UPDATE fix_proposals SET status = 'rejected', reason = $2, completed_at = now(), updated_at = now() WHERE id = $1`, [proposal.id, `Refused the replacement: ${literalError}`.slice(0, 500)]);
      return reply.status(422).send({ error: `The replacement is not a clean case definition: ${literalError}` });
    }
    const fileTextBefore = readFileSync(absFile, 'utf8');
    const current=decision && findCaseSource(proposal.case_key);
    if (!fileTextBefore.includes(before) || (decision && (!current || current.text!==before || current.file!==proposal.source_file))) {
      await query(`UPDATE fix_proposals SET status = 'pending', reason = $2 WHERE id = $1`, [proposal.id, 'Source changed after the proposal was generated']);
      return reply.status(409).send({ error: 'Proposal is stale because the case source changed' });
    }
    let refused: string | null;
    try {
      refused = await editCatalogFile(absFile, before, after, () => query(
        `UPDATE fix_proposals SET status = 'applied', reason = 'Approved by operator', completed_at = now(), updated_at = now() WHERE id = $1`,
        [proposal.id]));
    } catch (err) {
      await query(`UPDATE fix_proposals SET status = 'pending', reason = $2 WHERE id = $1`, [proposal.id, `Write failed: ${(err as Error).message}`]);
      return reply.status(500).send({ error: 'Could not write catalog file' });
    }
    if (refused) {
      await query(`UPDATE fix_proposals SET status = 'rejected', reason = $2, completed_at = now(), updated_at = now() WHERE id = $1`, [proposal.id, `Refused the replacement: ${refused}`.slice(0, 500)]);
      return reply.status(422).send({ error: `The replacement cannot be written: ${refused}` });
    }
    spawnReseed();
    if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) {
      await recordFixAction(proposal.run_id, 'rerun', `Operator approved the patch for ${proposal.case_key}; reseeding and resuming.`, { case_key: proposal.case_key, fix_proposal_id: proposal.id });
      await resumeAfterPatch(proposal.run_id, 'applied');
    }
    await audit(req, 'fix.applied', 'fix_proposal', proposal.id, { case_key: proposal.case_key, source_file: proposal.source_file, approved_by: req.actor?.id });
    return reply.send({ data: { id: proposal.id, status: 'applied', source_file: proposal.source_file } });
  });

  // --- Human-facing manual actions --------------------------------------

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    '/api/v1/fix-proposals/:id/reject',
    async (req, reply) => {
      const reason = String(req.body?.reason || 'Rejected by operator').slice(0, 500);
      const existing=(await query("SELECT * FROM fix_proposals WHERE id::text=$1",[req.params.id])).rows[0];
      const markRejectedIfStill = async () => {
        const { rows } = await query(
          `UPDATE fix_proposals SET status = 'rejected', reason = $2, completed_at = now(), updated_at = now()
            WHERE id::text = $1 AND status IN ('pending','claimed','applied') AND status=$3 RETURNING *`,
          [req.params.id, reason, existing?.status]
        );
        return rows[0];
      };
      let proposal: any;
      if (existing?.status==='applied') {
        const decision=await proposalPolicy(existing,'apply');
        if (decision && !decision.ok) return reply.status(403).send(decision);
        // Undo only this fix: put its own before-text back in place of its after-text, so later fixes to other cases
        // in the same file stay. When its after-text is no longer in the file (the case was changed since), refuse.
        const absFile = resolve(REPO_ROOT, String(existing.source_file || ''));
        if (!existing.before_source || !existing.after_source || !withinCatalog(absFile) || !existsSync(absFile)) {
          return reply.status(409).send({ error: 'This fix cannot be undone: its catalogue file or its recorded change is missing. Change the case by hand instead.' });
        }
        const refused = await editCatalogFile(absFile, existing.after_source, existing.before_source, async () => {
          proposal = await markRejectedIfStill();
          if (!proposal) throw Object.assign(new Error('Not a cancellable proposal'), { statusCode: 409 });
        });
        if (refused) {
          return reply.status(409).send({ error: `This fix cannot be undone on its own because the case was changed after it (${refused}). Change the case by hand instead.` });
        }
        spawnReseed();
      } else {
        proposal = await markRejectedIfStill();
        if (!proposal) return reply.status(409).send({ error: 'Not a cancellable proposal' });
      }
      if (!REVIEW_SOURCES.includes(proposal.rationale_inputs?.source)) {
        await recordFixAction(proposal.run_id, 'stop', `Operator rejected proposal for ${proposal.case_key}: ${reason}`, { fix_proposal_id: proposal.id });
        await resumeAfterPatch(proposal.run_id, 'rejected');
      }
      await audit(req, 'fix.rejected', 'fix_proposal', proposal.id, { reason });
      return reply.send({ data: proposal });
    }
  );
}

async function markRejected(id: string, reason: string, b: Record<string, unknown>): Promise<void> {
  await query(
    `UPDATE fix_proposals SET status = 'rejected', reason = $2, rationale = $3, rationale_inputs = $4::jsonb,
                               completed_at = now(), updated_at = now()
      WHERE id = $1`,
    [id, reason.slice(0, 500), String(b.rationale || '').slice(0, 8000), JSON.stringify(b.rationale_inputs || {})]
  );
}

/**
 * Runs the catalogue reseed once, waiting for it to end. The server ran the schema migration when it started, so the
 * reseed skips it (SEED_SKIP_MIGRATE): run on every applied fix, its ALTER TABLE locks deadlocked the workers' claims.
 */
function runReseedOnce(): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn('npx', ['tsx', 'apps/api/src/seed-realistic-catalog.ts'], {
      cwd: REPO_ROOT,
      env: { ...process.env, SEED_SKIP_MIGRATE: '1' },
      stdio: 'ignore',
      shell: process.platform === 'win32',
      detached: false,
    });
    child.on('error', fail);
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`reseed exit ${code}`))));
  });
}

const reseeds = createReseedQueue(runReseedOnce, (err) => console.warn(`[fix-proposals] reseed failed: ${err.message}`));

/** Ask for a catalogue reseed; fire-and-forget. Requests made while one runs are folded into one more run (reseed-queue.ts). */
export function spawnReseed(): void {
  void reseeds.request();
}
