/**
 * Code work API (work-items.ts, docs/APP-WORK.md).
 *
 *   GET  /api/v1/work-items[?application=&status=]     the list, and /:id with every step and check-in
 *   GET  /api/v1/work-items/applications               each application's switch and why nothing moves
 *   POST /api/v1/work-items/:id/{go|approve|retry|cancel}      a person's decisions
 *   POST /api/v1/work-items/{claim|offer}, /:id/{progress|may-check-in|complete}      the builder's side
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { audit } from '../middleware/rbac.js';
import { claimItem, complete, decide, get, list, mayCheckIn, offerIssue, overview, progress, WorkError } from '../work-items.js';

async function answer(reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    const data = await work();
    return data === null ? reply.status(204).send() : reply.send({ data });
  } catch (err) {
    if (err instanceof WorkError) return reply.status(err.statusCode).send({ error: err.message });
    throw err;
  }
}

export async function workItemRoutes(app: FastifyInstance) {
  type Ref = { Params: { id: string }; Body: Record<string, unknown> };
  app.get('/api/v1/work-items', (req, reply) => answer(reply, () => list(req.query as any)));
  app.get('/api/v1/work-items/applications', (_req, reply) => answer(reply, overview));
  app.get<Ref>('/api/v1/work-items/:id', (req, reply) => answer(reply, () => get(req.params.id)));

  app.post<{ Body: Record<string, unknown> }>('/api/v1/work-items/claim', (req, reply) => answer(reply, async () => {
    const b = req.body || {};
    const worker = typeof b.worker_id === 'string' && b.worker_id.trim() ? b.worker_id.trim().slice(0, 120) : null;
    if (!worker) throw new WorkError(400, 'worker_id is required');
    return claimItem(worker, Array.isArray(b.applications) ? b.applications.map(String) : undefined);
  }));
  app.post<{ Body: Record<string, unknown> }>('/api/v1/work-items/offer', (req, reply) =>
    answer(reply, () => offerIssue(req.body || {}, String(req.body?.worker_id || 'builder'))));
  app.post<Ref>('/api/v1/work-items/:id/progress', (req, reply) => answer(reply, () => progress(req.params.id, req.body || {})));
  app.post<Ref>('/api/v1/work-items/:id/may-check-in', (req, reply) => answer(reply, () => mayCheckIn(req.params.id, req.body || {})));
  app.post<Ref>('/api/v1/work-items/:id/complete', (req, reply) => answer(reply, async () => {
    const item = await complete(req.params.id, req.body || {});
    await audit(req, `work_item.${item.status}`, 'work_item', item.id, { key: item.key, commit: item.commit_sha, application: item.application_key });
    return item;
  }));

  for (const action of ['go', 'approve', 'retry', 'cancel']) {
    app.post<Ref>(`/api/v1/work-items/:id/${action}`, (req, reply) => answer(reply, async () => {
      const by = req.actor?.id || (typeof req.body?.by === 'string' && req.body.by.slice(0, 120)) || 'operator';
      const item = await decide(req.params.id, action, by, req.body || {});
      await audit(req, `work_item.${action}`, 'work_item', item.id, { key: item.key, by });
      return item;
    }));
  }
}
