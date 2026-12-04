/**
 * Evidence listing, upload, and file serve from the evidence store.
 * Workers upload artefacts per execution (storage_key evidence/<execution-id>/<file>);
 * the bytes are stored in the database (evidence_blobs), never on disk.
 */
import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import { query } from '../db/client.js';
import { EVIDENCE_RETENTION_DAYS, evidenceUrl, pruneEvidence, readEvidence, saveEvidence } from '../evidence-store.js';
import { audit } from '../middleware/rbac.js';
import { buildStepView, stepLogOf } from '../run-steps.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A step log larger than this is not parsed for the run view (it is still downloadable). */
const MAX_STEP_LOG_BYTES = 2 * 1024 * 1024;

export async function evidenceRoutes(app: FastifyInstance) {
  // Evidence for one execution result
  app.get<{ Params: { resultId: string } }>(
    '/api/v1/execution-results/:resultId/evidence',
    async (req, reply) => {
      if (!UUID.test(req.params.resultId)) return reply.status(404).send({ error: 'Result not found' });
      const { rows } = await query(
        `SELECT * FROM evidence WHERE execution_result_id = $1 ORDER BY created_at`,
        [req.params.resultId]
      );
      return reply.send({
        data: rows.map((r) => ({ ...r, url: evidenceUrl(r.storage_key) })),
      });
    }
  );

  /**
   * The run view of one result: each step with what is done, what should happen,
   * what actually happened, the step's status and the evidence captured at it
   * (built by run-steps.ts from the runner's stored step log, or its remarks).
   */
  app.get<{ Params: { resultId: string } }>(
    '/api/v1/execution-results/:resultId/steps',
    async (req, reply) => {
      if (!UUID.test(req.params.resultId)) return reply.status(404).send({ error: 'Result not found' });
      const { rows } = await query(
        `SELECT er.id, er.execution_id, er.test_case_id, er.status, er.verdict, er.duration_ms, er.started_at, er.finished_at,
                er.message, er.classification, er.remarks,
                tc.key AS case_key, tc.name AS case_name, tc.execution_method, tc.steps AS case_steps, tc.validation_rules
           FROM execution_results er
           JOIN test_cases tc ON tc.id = er.test_case_id
          WHERE er.id = $1::uuid`,
        [req.params.resultId]
      );
      const r = rows[0];
      if (!r) return reply.status(404).send({ error: 'Result not found' });
      const ev = await query(
        `SELECT id, evidence_type, content_type, size_bytes, storage_key, redacted, metadata, created_at
           FROM evidence WHERE execution_result_id = $1 ORDER BY created_at`,
        [r.id]
      );
      const evidence = ev.rows.map((e: any) => ({ ...e, url: evidenceUrl(e.storage_key) }));
      const logItem = stepLogOf(evidence);
      let log: unknown = null;
      if (logItem && Number(logItem.size_bytes || 0) <= MAX_STEP_LOG_BYTES) {
        const found = await readEvidence(logItem.storage_key);
        if (found) {
          try { log = JSON.parse(found.data.toString('utf8')); } catch { log = null; }
        }
      }
      const view = buildStepView({
        caseSteps: r.case_steps,
        executionMethod: r.execution_method,
        validationRules: r.validation_rules,
        result: { status: r.status, message: r.message, remarks: r.remarks, duration_ms: r.duration_ms },
        log,
        evidence,
      });
      return reply.send({
        data: {
          result_id: r.id,
          execution_id: r.execution_id,
          case: { id: r.test_case_id, key: r.case_key, name: r.case_name, execution_method: r.execution_method },
          status: r.status,
          verdict: r.verdict,
          duration_ms: r.duration_ms,
          started_at: r.started_at,
          finished_at: r.finished_at,
          message: r.message,
          classification: r.classification,
          remarks: Array.isArray(r.remarks) ? r.remarks : [],
          final_url: log && typeof log === 'object' ? (log as any).final_url ?? null : null,
          ...view,
          evidence_total: evidence.length,
        },
      });
    }
  );

  // All evidence for an execution — or for a whole run: the console's run list
  // links to a run by its run group (metadata.run_group, one row per run however
  // many executions it was split into), and /ui/executions/:id answers for the
  // group. This lookup used to know only execution ids, so every grouped run
  // opened with "No evidence was recorded" although its evidence was stored.
  app.get<{ Params: { id: string } }>(
    '/api/v1/executions/:id/evidence',
    async (req, reply) => {
      const exec = await query(
        `SELECT id FROM executions WHERE metadata->>'run_group' = $1
         UNION
         SELECT id FROM executions WHERE id::text = $1 OR key = $1`,
        [req.params.id]
      );
      if (!exec.rows.length) return reply.status(404).send({ error: 'Execution not found' });

      const { rows } = await query(
        `SELECT e.*, er.test_case_id, er.status AS result_status, er.message
         FROM evidence e
         JOIN execution_results er ON er.id = e.execution_result_id
         WHERE er.execution_id = ANY($1::uuid[])
         ORDER BY e.created_at`,
        [exec.rows.map((r: any) => r.id)]
      );
      return reply.send({
        data: rows.map((r) => ({ ...r, url: evidenceUrl(r.storage_key) })),
      });
    }
  );

  /**
   * Worker upload. The artefact is stored under the execution it belongs to and
   * only becomes evidence once a result references the returned storage_key.
   * `probe: true` is the worker's preflight write test.
   */
  app.post<{ Body: Record<string, unknown> }>('/api/v1/evidence/upload', async (req, reply) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name : '';
    const encoded = typeof b.content_base64 === 'string' ? b.content_base64 : '';
    if (!name || !encoded) return reply.status(400).send({ error: 'name and content_base64 required' });

    let folder = '_probe';
    if (b.probe !== true) {
      const exec = await query(
        `SELECT id, status FROM executions WHERE id::text = $1 OR key = $1`,
        [String(b.execution_id || '')]
      );
      if (!exec.rows[0]) return reply.status(404).send({ error: 'Execution not found' });
      folder = exec.rows[0].id;
    }

    try {
      const saved = await saveEvidence(folder, name, Buffer.from(encoded, 'base64'));
      if (typeof b.sha256 === 'string' && b.sha256 && b.sha256 !== saved.sha256) {
        return reply.status(422).send({ error: 'sha256 mismatch — upload corrupted', expected: b.sha256, actual: saved.sha256 });
      }
      return reply.status(201).send({ data: { ...saved, url: evidenceUrl(saved.storage_key) } });
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message });
    }
  });

  /** Retention on demand: drop evidence older than N days (default EVIDENCE_RETENTION_DAYS). */
  app.post<{ Body: { older_than_days?: number } }>('/api/v1/evidence/prune', async (req, reply) => {
    const days = Number(req.body?.older_than_days ?? EVIDENCE_RETENTION_DAYS);
    if (!(days >= 1)) return reply.status(400).send({ error: 'older_than_days must be at least 1 (or set EVIDENCE_RETENTION_DAYS)' });
    const result = await pruneEvidence(days);
    await audit(req, 'evidence.prune', 'evidence', undefined, { ...result });
    return reply.send({ data: result });
  });

  // Serve a file by storage_key (resolved inside the evidence store only)
  app.get('/api/v1/evidence/file', async (req, reply) => {
    const q = req.query as { key?: string };
    const key = q.key || '';
    const found = key ? await readEvidence(key) : null;
    if (!found) {
      return reply.status(404).send({ error: 'File not found', key: path.basename(key) });
    }
    return reply
      .header('x-content-type-options', 'nosniff')
      .type(found.contentType)
      .send(found.data);
  });
}
