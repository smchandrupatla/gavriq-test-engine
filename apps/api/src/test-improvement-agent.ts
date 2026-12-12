/**
 * Periodically enqueue a small, bounded batch of catalog cases for the host
 * fixer agent to review. The agent produces a patch proposal; it never writes
 * catalog files itself. In `propose` mode an operator must approve each patch.
 */
import { query } from './db/client.js';
import { catalogCaseSourceKeys, findCaseSource } from './routes/catalog-source.js';

const PERIOD_MS = Math.max(60_000, Number(process.env.TEST_IMPROVEMENT_TICK_MS) || 6 * 60 * 60_000);
const BATCH_SIZE = Math.max(1, Math.min(100, Number(process.env.TEST_IMPROVEMENT_BATCH_SIZE) || 25));
const QUEUE_CAP = Math.max(BATCH_SIZE, Math.min(500, Number(process.env.TEST_IMPROVEMENT_QUEUE_CAP) || 50));
const REVIEW_EVERY_DAYS = Math.max(7, Math.min(365, Number(process.env.TEST_IMPROVEMENT_REVIEW_DAYS) || 90));

/** Enqueue oldest/never reviewed cases while keeping an offline agent's backlog bounded. */
export async function enqueueTestImprovementReviews(): Promise<number> {
  if (process.env.TEST_IMPROVEMENT_AGENT_ENABLED === 'false') return 0;
  const pending = await query(
    `SELECT count(*)::int AS n FROM fix_proposals
     WHERE rationale_inputs->>'source' = 'periodic_review' AND status IN ('pending','claimed')`
  );
  const room = Math.min(BATCH_SIZE, Math.max(0, QUEUE_CAP - Number(pending.rows[0]?.n || 0)));
  if (!room) return 0;
  const sourceKeys = catalogCaseSourceKeys();
  if (!sourceKeys.length) return 0;

  const candidates = await query(
    `SELECT tc.key, tc.version
       FROM test_cases tc
      WHERE tc.lifecycle NOT IN ('archived','deprecated')
        AND tc.key = ANY($2::text[])
        AND NOT EXISTS (
          SELECT 1 FROM fix_proposals p
           WHERE p.case_key = tc.key
             AND p.rationale_inputs->>'source' = 'periodic_review'
             AND p.status IN ('pending','claimed','applied','rejected','no_change')
             AND p.created_at > now() - ($1::int * interval '1 day')
        )
        AND NOT EXISTS (
          SELECT 1 FROM fix_proposals p
           WHERE p.case_key = tc.key AND p.status IN ('pending','claimed')
        )
      ORDER BY (
        SELECT max(p.created_at) FROM fix_proposals p
         WHERE p.case_key = tc.key AND p.rationale_inputs->>'source' = 'periodic_review'
      ) NULLS FIRST, tc.updated_at, tc.key
      LIMIT $3`,
    [REVIEW_EVERY_DAYS, sourceKeys, room]
  );

  let queued = 0;
  for (const row of candidates.rows) {
    if (queued >= room) break;
    const source = findCaseSource(String(row.key));
    if (!source) continue;
    const runId = `case-review-${new Date().toISOString().slice(0, 10)}`;
    const inserted = await query(
      `INSERT INTO fix_proposals (run_id, attempt, case_key, source_file, signature, rationale_inputs)
       VALUES ($1, 0, $2, $3, $4, $5::jsonb)
       ON CONFLICT (case_key) WHERE status IN ('pending','claimed') DO NOTHING
       RETURNING id`,
      [runId, row.key, source.file, `periodic:${row.key}:${row.version}`, JSON.stringify({ source: 'periodic_review', case_version: row.version })]
    );
    queued += inserted.rowCount || 0;
  }
  if (queued) console.log(`[test-improvement-agent] queued ${queued} case review(s)`);
  return queued;
}

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export function startTestImprovementTicker(): void {
  if (timer || process.env.TEST_IMPROVEMENT_AGENT_ENABLED === 'false' || process.env.SCHEDULER_IN_PROCESS === 'false') return;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try { await enqueueTestImprovementReviews(); }
    catch (err) { console.warn('[test-improvement-agent] enqueue failed:', (err as Error).message); }
    finally { ticking = false; }
  };
  timer = setInterval(tick, PERIOD_MS);
  timer.unref?.();
  void tick();
  console.log(`[test-improvement-agent] ticker every ${PERIOD_MS}ms; batch=${BATCH_SIZE}; queue cap=${QUEUE_CAP}`);
}

export function stopTestImprovementTicker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
