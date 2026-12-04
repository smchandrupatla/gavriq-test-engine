/**
 * Daily Quality Insights — once a day per application, at a set local time,
 * the API writes a new Quality Insights version (snapshot + review with its
 * recommendations) exactly as "Refresh insights" does: by Claude when
 * ANTHROPIC_API_KEY is configured, by the built-in rules otherwise. Each day's
 * version is kept, so the history on the Quality insights screen is browsable.
 *
 *   GET   /api/v1/insights/daily[?application_key=]   the daily job of every (or one) application,
 *                                                     with next_run_at and the last outcome
 *   PATCH /api/v1/insights/daily/:application         {enabled, time_of_day "HH:MM", timezone, window_days}
 *
 * Configuration (environment):
 *   INSIGHTS_DAILY=false          do not start the daily ticker on this API
 *   INSIGHTS_DAILY_AT=06:00       time of day newly seeded applications get
 *   INSIGHTS_DAILY_TICK_MS=60000  how often the ticker checks
 *   SCHEDULER_TZ                  time zone newly seeded applications get (default UTC)
 *
 * Every application gets a row in insights_schedules at boot and on each tick
 * (INSERT … ON CONFLICT DO NOTHING), so seeding is idempotent and edits made
 * on the screen survive restarts. A day's occurrence is claimed with a
 * compare-and-set on last_slot, so several API replicas never write two
 * versions for the same day. A freshly seeded application whose time already
 * passed today catches up once; an edit never fires at once — the next
 * occurrence after the edit is the next run.
 */
import type { FastifyInstance } from 'fastify';
import { query } from '../db/client.js';
import { defaultTimeZone, lastFire, nextFire } from '../cron.js';
import { audit } from '../middleware/rbac.js';
import { startInsightVersion } from '../routes/insights.js';

export const DAILY_REQUESTED_BY = 'daily-insights';

export interface DailyRow {
  application_id: string;
  enabled: boolean;
  time_of_day: string;
  timezone: string;
  window_days: number;
  last_slot: string | Date | null;
  last_run_at?: string | Date | null;
  last_outcome?: string | null;
  last_insight_id?: string | null;
  last_error?: string | null;
}

/** "6:00", "06:00", "0600" → "06:00"; anything else → null. */
export function parseTimeOfDay(v: unknown): string | null {
  const m = /^\s*(\d{1,2}):?(\d{2})\s*$/.exec(String(v ?? ''));
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** The five-field cron expression for "every day at HH:MM". */
export function dailyCron(timeOfDay: string): string {
  const t = parseTimeOfDay(timeOfDay) || '06:00';
  const [h, m] = t.split(':');
  return `${Number(m)} ${Number(h)} * * *`;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function defaultDailyTime(): string {
  return parseTimeOfDay(process.env.INSIGHTS_DAILY_AT) || '06:00';
}

const tzOf = (row: Pick<DailyRow, 'timezone'>) => (isValidTimeZone(row.timezone) ? row.timezone : defaultTimeZone());

/**
 * The occurrence to run now, or null. Due when today's (last 24 h's) scheduled
 * minute has passed and has not been claimed yet.
 */
export function dueSlot(row: Pick<DailyRow, 'enabled' | 'time_of_day' | 'timezone' | 'last_slot'>, now: Date): Date | null {
  if (!row.enabled) return null;
  const slot = lastFire(dailyCron(row.time_of_day), now, tzOf(row));
  if (!slot) return null;
  if (row.last_slot && new Date(row.last_slot).getTime() >= slot.getTime()) return null;
  return slot;
}

/** When the next version will be written: now when one is due, else the next occurrence. */
export function nextRunAt(row: Pick<DailyRow, 'enabled' | 'time_of_day' | 'timezone' | 'last_slot'>, now: Date): Date | null {
  if (!row.enabled) return null;
  if (dueSlot(row, now)) return now;
  return nextFire(dailyCron(row.time_of_day), now, tzOf(row));
}

/** The most recent past occurrence; an edit stores it as claimed so it never fires immediately. */
export function lastOccurrence(timeOfDay: string, timezone: string, now: Date): Date | null {
  return lastFire(dailyCron(timeOfDay), now, isValidTimeZone(timezone) ? timezone : defaultTimeZone());
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

/** Give every application a daily job. Idempotent; returns how many were added. */
export async function seedDailyInsights(): Promise<number> {
  const { rowCount } = await query(
    `INSERT INTO insights_schedules (application_id, time_of_day, timezone)
     SELECT id, $1, $2 FROM applications
     ON CONFLICT (application_id) DO NOTHING`,
    [defaultDailyTime(), defaultTimeZone()]
  );
  return rowCount ?? 0;
}

const SELECT = `SELECT s.*, a.key AS application_key, a.name AS application_name,
                       qi.version AS last_version, qi.status AS last_version_status
                FROM insights_schedules s
                JOIN applications a ON a.id = s.application_id
                LEFT JOIN quality_insights qi ON qi.id = s.last_insight_id`;

export function describeDaily(row: any, now = new Date(), running = tickerRunning) {
  const next = nextRunAt(row, now);
  return {
    application_id: row.application_id,
    application_key: row.application_key,
    application_name: row.application_name,
    enabled: row.enabled,
    time_of_day: row.time_of_day,
    timezone: tzOf(row),
    window_days: row.window_days,
    cron_expression: dailyCron(row.time_of_day),
    description: row.enabled
      ? `Every day at ${row.time_of_day} (${tzOf(row)}), a new Quality insights version with recommendations is written for ${row.application_name || 'this application'}.`
      : 'The daily review is paused; versions are only written when someone presses Refresh insights.',
    next_run_at: next ? next.toISOString() : null,
    last_run_at: row.last_run_at ?? null,
    last_outcome: row.last_outcome ?? null,
    last_error: row.last_error ?? null,
    last_insight_id: row.last_insight_id ?? null,
    last_version: row.last_version ?? null,
    ticker_running: running,
    updated_by: row.updated_by ?? null,
    updated_at: row.updated_at ?? null,
  };
}

export async function listDaily(applicationKey?: string | null): Promise<any[]> {
  const { rows } = await query<any>(
    `${SELECT} ${applicationKey ? 'WHERE a.key = $1 OR a.id::text = $1' : ''} ORDER BY a.name`,
    applicationKey ? [applicationKey] : []
  );
  return rows;
}

type Runner = (app: { id: string; key: string; name: string }, row: DailyRow) => Promise<{ outcome: string; insightId: string | null; error: string | null }>;

/** Writes one application's daily version and waits for its review. */
export const defaultRunner = (log: Pick<FastifyInstance['log'], 'warn' | 'error'>): Runner => async (app, row) => {
  const started = await startInsightVersion(app, { trigger: 'daily', requestedBy: DAILY_REQUESTED_BY, windowDays: row.window_days, log });
  if ('busy' in started) return { outcome: 'skipped_busy', insightId: started.busy?.id ?? null, error: 'A version was already being written' };
  await started.done;
  const { rows } = await query(`SELECT status, error FROM quality_insights WHERE id = $1`, [started.row.id]);
  return { outcome: rows[0]?.status === 'ready' ? 'ready' : 'failed', insightId: started.row.id, error: rows[0]?.error ?? null };
};

/** Run every due daily job once. Returns the application keys a version was started for. */
export async function tickDailyInsights(now: Date, run: Runner): Promise<string[]> {
  await seedDailyInsights();
  const rows = await listDaily();
  const fired: string[] = [];
  for (const row of rows) {
    const slot = dueSlot(row, now);
    if (!slot) continue;
    // Claim the occurrence: only one replica wins it.
    const claim = await query(
      `UPDATE insights_schedules SET last_slot = $2, last_run_at = now(), last_outcome = 'running', last_error = NULL
       WHERE application_id = $1 AND (last_slot IS NULL OR last_slot < $2) RETURNING application_id`,
      [row.application_id, slot.toISOString()]
    );
    if (!claim.rowCount) continue;
    fired.push(row.application_key);
    let result: { outcome: string; insightId: string | null; error: string | null };
    try {
      result = await run({ id: row.application_id, key: row.application_key, name: row.application_name }, row);
    } catch (err) {
      result = { outcome: 'error', insightId: null, error: (err as Error).message };
    }
    await query(
      `UPDATE insights_schedules SET last_outcome = $2, last_insight_id = COALESCE($3::uuid, last_insight_id), last_error = $4 WHERE application_id = $1`,
      [row.application_id, result.outcome, result.insightId, result.error]
    );
    console.log(`[insights] daily review for ${row.application_key}: ${result.outcome}`);
  }
  return fired;
}

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
let tickerRunning = false;

export function startDailyInsightsTicker(log: Pick<FastifyInstance['log'], 'warn' | 'error'>, intervalMs = Number(process.env.INSIGHTS_DAILY_TICK_MS || 60_000)) {
  if (timer || process.env.INSIGHTS_DAILY === 'false' || process.env.SCHEDULER_IN_PROCESS === 'false') return;
  const runner = defaultRunner(log);
  const tick = async () => {
    // A review can take minutes with Claude; the next tick must not start a second one.
    if (ticking) return;
    ticking = true;
    try { await tickDailyInsights(new Date(), runner); } catch (err) { log.warn({ err }, 'insights: daily tick failed'); }
    finally { ticking = false; }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tickerRunning = true;
  setTimeout(tick, 5_000).unref?.();
  console.log(`[insights] daily ticker every ${intervalMs}ms`);
}

export function stopDailyInsightsTicker() {
  if (timer) clearInterval(timer);
  timer = null;
  tickerRunning = false;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** Validates a PATCH body; returns the fields to set or an error message. */
export function readDailyPatch(b: Record<string, unknown>): { fields: Partial<Pick<DailyRow, 'enabled' | 'time_of_day' | 'timezone' | 'window_days'>> } | { error: string } {
  const fields: Partial<Pick<DailyRow, 'enabled' | 'time_of_day' | 'timezone' | 'window_days'>> = {};
  if (b.enabled !== undefined) {
    if (typeof b.enabled !== 'boolean') return { error: 'enabled must be true or false' };
    fields.enabled = b.enabled;
  }
  if (b.time_of_day !== undefined) {
    const t = parseTimeOfDay(b.time_of_day);
    if (!t) return { error: 'time_of_day must be a time such as 06:00' };
    fields.time_of_day = t;
  }
  if (b.timezone !== undefined) {
    if (!isValidTimeZone(b.timezone)) return { error: 'timezone must be an IANA time zone such as Europe/London' };
    fields.timezone = b.timezone;
  }
  if (b.window_days !== undefined) {
    const n = Math.floor(Number(b.window_days));
    if (!Number.isFinite(n) || n < 1 || n > 90) return { error: 'window_days must be between 1 and 90' };
    fields.window_days = n;
  }
  if (!Object.keys(fields).length) return { error: 'Nothing to change: send enabled, time_of_day, timezone or window_days' };
  return { fields };
}

export async function dailyInsightRoutes(app: FastifyInstance) {
  app.get('/api/v1/insights/daily', async (req, reply) => {
    const q = req.query as Record<string, string>;
    await seedDailyInsights();
    const rows = await listDaily(q.application_key || q.application_id || null);
    if ((q.application_key || q.application_id) && !rows.length) return reply.status(404).send({ error: 'Application not found' });
    const now = new Date();
    return reply.send({ data: rows.map((r) => describeDaily(r, now)), ticker_running: tickerRunning, ai_configured: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) });
  });

  app.patch<{ Params: { application: string }; Body: Record<string, unknown> }>('/api/v1/insights/daily/:application', async (req, reply) => {
    await seedDailyInsights();
    const [row] = await listDaily(req.params.application);
    if (!row) return reply.status(404).send({ error: 'Application not found' });
    const parsed = readDailyPatch(req.body || {});
    if ('error' in parsed) return reply.status(400).send({ error: parsed.error });
    const next = { ...row, ...parsed.fields };
    // The occurrence that has just passed counts as done, so an edit never writes a version at once.
    const passed = lastOccurrence(next.time_of_day, next.timezone, new Date());
    await query(
      `UPDATE insights_schedules SET enabled = $2, time_of_day = $3, timezone = $4, window_days = $5,
              last_slot = GREATEST(last_slot, $6::timestamptz), updated_by = $7, updated_at = now()
       WHERE application_id = $1`,
      [row.application_id, next.enabled, next.time_of_day, next.timezone, next.window_days, passed ? passed.toISOString() : null, req.actor?.id ?? null]
    );
    await audit(req, 'insights.daily.update', 'application', row.application_id, parsed.fields);
    const [saved] = await listDaily(row.application_id);
    return reply.send({ data: describeDaily(saved) });
  });
}
