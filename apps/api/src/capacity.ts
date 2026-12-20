/**
 * Capacity governor: the allocation manager's judgement of how much work the machine can carry at once.
 *
 * Why. Forty workers do not mean forty cases at a time can run. The browsers dominate the machine's processor: measured on the local stack,
 * an API check takes about a second and almost no processor, a Playwright case drives one browser for about 40 seconds, and a Selenium
 * journey drives one for minutes. Letting every free worker start whatever is next in the queue overloads the machine (page and sign-in
 * timeouts, false failures); holding a fixed number of workers back leaves the machine half empty while light work waits.
 *
 * What. Every case has a weight class from how it runs; an execution weighs the rounded average of its cases; the machine has a budget in
 * those weight units. A free worker takes the next execution that FITS in what is left of the budget, so light work fills the gaps while
 * heavy work waits its turn (a heavy execution that has waited long is let through slightly over budget, so it is never starved). The
 * budget moves by itself: it grows while the machine is healthy and full, and shrinks when load or timeouts show it is overloaded.
 *
 *   light  (1)  runs with no browser: API and HTTP checks, probes. Seconds long, almost no processor.
 *   medium (3)  drives one browser (Playwright). Under a minute or so, about one processor core while it runs.
 *   heavy  (6)  drives a browser through a long journey (Selenium, SIT), or any case estimated at five minutes or more.
 *
 * This file is the decisions only (pure, tested in tests/capacity.test.ts) plus the small state and loop that feed them real readings.
 */
import { cpus, loadavg } from 'node:os';

export type WeightClass = 'light' | 'medium' | 'heavy';

export const WEIGHT: Record<WeightClass, number> = { light: 1, medium: 3, heavy: 6 };

/** Plain-language names for screens and API consumers. */
export const WEIGHT_LABEL: Record<WeightClass, { label: string; plain: string }> = {
  light: { label: 'Lightweight', plain: 'Runs without a browser (an API or HTTP check). Quick and uses very little of the machine.' },
  medium: { label: 'Medium weight', plain: 'Drives one browser for about a minute or less. Uses about one processor core while it runs.' },
  heavy: { label: 'Heavyweight', plain: 'Drives a browser through a long journey (or is estimated at five minutes or more). Holds a core for minutes.' },
};

/** Estimated-duration buckets of a case that count as "long" (the buckets are fixed by the test_cases table). */
export const LONG_ESTIMATES = ['5-15m', '15-60m', '60m+'] as const;

/** The weight class of one case, from how it runs and how long it is estimated to take. A method nobody has classified counts as medium. */
export function classifyCase(input: { method?: string | null; estimatedDuration?: string | null }): WeightClass {
  const method = String(input.method ?? '').toLowerCase();
  const long = (LONG_ESTIMATES as readonly string[]).includes(String(input.estimatedDuration ?? ''));
  if (method === 'selenium') return 'heavy';
  if (method === 'playwright') return long ? 'heavy' : 'medium';
  if (method === 'http' || method === 'performance') return long ? 'medium' : 'light';
  return 'medium';
}

/** The weight of an execution that runs these cases one after another: the rounded average of theirs, never below 1. No cases weigh 1. */
export function executionWeight(classes: WeightClass[]): number {
  if (!classes.length) return 1;
  const mean = classes.reduce((n, c) => n + WEIGHT[c], 0) / classes.length;
  return Math.max(1, Math.round(mean));
}

/** The class a weight falls in (an execution mixing cases lands between the three). */
export function weightClassOf(weight: number): WeightClass {
  return weight <= 2 ? 'light' : weight <= 4 ? 'medium' : 'heavy';
}

const LONG_SQL = LONG_ESTIMATES.map((e) => `'${e}'`).join(',');

/** SQL for the weight of one case row `alias` of test_cases; it must give the same answer as classifyCase (tests/capacity.test.ts checks it does). */
export function caseWeightSql(alias: string): string {
  return `(CASE
    WHEN ${alias}.execution_method = 'selenium' THEN ${WEIGHT.heavy}
    WHEN ${alias}.execution_method = 'playwright' THEN CASE WHEN ${alias}.estimated_duration IN (${LONG_SQL}) THEN ${WEIGHT.heavy} ELSE ${WEIGHT.medium} END
    WHEN ${alias}.execution_method IN ('http','performance') THEN CASE WHEN ${alias}.estimated_duration IN (${LONG_SQL}) THEN ${WEIGHT.medium} ELSE ${WEIGHT.light} END
    ELSE ${WEIGHT.medium} END)`;
}

/** SQL for the weight of the execution row `alias`: the weight stamped when it started, else worked out from its cases. */
export function executionWeightSql(alias: string): string {
  return `COALESCE((${alias}.metadata->>'weight')::int,
    GREATEST(1, ROUND(COALESCE((SELECT avg(${caseWeightSql('wtc')}) FROM test_cases wtc WHERE wtc.id = ANY(${alias}.test_case_ids)), 1))::int))`;
}

// ---- admission ----------------------------------------------------------------------------------------------------------------------

/** A heavy execution that has waited this long may go over the budget by `AGED_OVERSHOOT`, so light work cannot starve it for ever. */
export const AGED_AFTER_MS = 5 * 60_000;
export const AGED_OVERSHOOT = 1.25;

/**
 * May an execution of this weight start now? Yes when the governor is off, when nothing at all is running (an idle machine is never
 * held back), when it fits in what is left of the budget, or when it has waited a long time and fits within a small overshoot.
 */
export function admits(input: { enabled: boolean; budget: number; used: number; weight: number; waitedMs?: number }): boolean {
  if (!input.enabled) return true;
  if (input.used <= 0) return true;
  if (input.used + input.weight <= input.budget) return true;
  return (input.waitedMs ?? 0) >= AGED_AFTER_MS && input.used + input.weight <= input.budget * AGED_OVERSHOOT;
}

// ---- the self-adjusting budget -------------------------------------------------------------------------------------------------------

export interface CapacityConfig {
  enabled: boolean;
  /** The budget never goes below / above these, and starts at `start` (weight units). */
  min: number; max: number; start: number;
  /** Machine load (one-minute load average per processor core) above which the budget shrinks at once, and below which it may grow. */
  shrinkLoadPerCore: number; growLoadPerCore: number;
  /** Share of results in the last minutes that timed out above which the budget shrinks, but only while the processors are busy (`busyCpu`): a case that times out on a quiet machine is slow or broken, not crowded out. */
  shrinkTimeoutShare: number; busyCpu: number;
  /** Processors busier than this (share of all cores over the last interval) stop the budget growing. */
  growCpu: number;
  /** A run's worker limit (the SLA plan's target) stops being a hard stop: the budget bounds the work instead, so no worker idles behind a run's cap. */
  softRunCap: boolean;
}

export function defaultConfig(env: NodeJS.ProcessEnv = process.env): CapacityConfig {
  const flag = env.CAPACITY_GOVERNOR;
  const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    // On for the dedicated local stack (the 40-worker development machine); anything else opts in with CAPACITY_GOVERNOR=1.
    enabled: flag === '1' || (flag !== '0' && env.GPW_DEDICATED_LOCAL === '1'),
    min: num(env.CAPACITY_MIN, 8), max: num(env.CAPACITY_MAX, 120), start: num(env.CAPACITY_START, 36),
    shrinkLoadPerCore: num(env.CAPACITY_SHRINK_LOAD, 12), growLoadPerCore: num(env.CAPACITY_GROW_LOAD, 8),
    shrinkTimeoutShare: 0.12, busyCpu: 0.85, growCpu: 0.8,
    softRunCap: env.CAPACITY_SOFT_RUN_CAP !== '0',
  };
}

export interface Signals {
  /** One-minute load average divided by the number of processor cores. */
  loadPerCore: number;
  /** Share of all processor time in use over the last interval (0 to 1); null before the first interval has passed. */
  cpu: number | null;
  /** Timed-out results divided by all results over the last few minutes, and how many results that was. */
  timeoutShare: number; results: number;
  /** Weight in use now. */
  used: number;
  /** Work is queued that does not fit in what is left of the budget, so the budget (not a lack of work) is what holds it back. */
  blocked?: boolean;
  /** Milliseconds since the budget last shrank because of timeouts; the timeouts counted are minutes old, so one bad spell must not be answered over and over. */
  sinceShrinkMs?: number;
}

/** After a shrink for timeouts the next one waits this long, while the evidence is replaced by results from the smaller budget. */
export const SHRINK_COOLDOWN_MS = 150_000;

/** Fewest results over the window before the timeout share is believed. */
export const MIN_RESULTS = 20;

/**
 * The next budget from the current one and what the machine is showing. Shrinks fast and grows slowly, so a bad minute is answered at once
 * and a good one is trusted only while the budget is actually in use (a budget nobody fills tells nothing about whether it is high enough).
 *   shrink  load per core above the limit, or many timeouts while the processors are busy (then crowding is the likely cause);
 *   grow    processors have room and load is moderate and the budget is in use: by 2, or by a tenth while the processors are mostly idle;
 *   hold    otherwise.
 */
export function nextBudget(budget: number, s: Signals, cfg: CapacityConfig): { budget: number; reason: string } {
  const clamp = (v: number) => Math.min(cfg.max, Math.max(cfg.min, Math.round(v)));
  const believed = s.results >= MIN_RESULTS;
  // Without a reading of the processors (the first look after a start), a load above the growth limit counts as busy and anything below as moderate.
  const cpu = s.cpu ?? (s.loadPerCore > cfg.growLoadPerCore ? 1 : 0.7);
  if (s.loadPerCore > cfg.shrinkLoadPerCore) return { budget: clamp(budget * 0.7), reason: `machine overloaded (load ${s.loadPerCore.toFixed(1)} per core)` };
  if (believed && s.timeoutShare > cfg.shrinkTimeoutShare && cpu > cfg.busyCpu && (s.sinceShrinkMs ?? Infinity) >= SHRINK_COOLDOWN_MS) return { budget: clamp(budget * 0.8), reason: `${Math.round(s.timeoutShare * 100)}% of recent results timed out while the processors were ${Math.round(cpu * 100)}% busy` };
  const room = cpu < cfg.growCpu && s.loadPerCore < cfg.growLoadPerCore;
  if (room && (s.used >= budget * 0.8 || s.blocked === true)) return { budget: clamp(budget + (cpu < 0.6 ? Math.max(2, Math.round(budget * 0.1)) : 2)), reason: `full, and the processors are ${Math.round(cpu * 100)}% busy: room to take more` };
  return { budget: clamp(budget), reason: !room ? `holding: processors ${Math.round(cpu * 100)}% busy, load ${s.loadPerCore.toFixed(1)} per core` : 'holding: the budget is not fully used' };
}

// ---- the running state ---------------------------------------------------------------------------------------------------------------

export interface CapacityChange { at: string; from: number; to: number; reason: string }

const state = {
  cfg: defaultConfig(),
  budget: 0,
  reason: 'start',
  changedAt: 0,
  used: 0,
  byClass: { light: 0, medium: 0, heavy: 0 } as Record<WeightClass, number>,
  signals: null as Signals | null,
  history: [] as CapacityChange[],
  lastShrinkAt: 0,
};
state.budget = state.cfg.start;

export function capacityConfig(): CapacityConfig { return { ...state.cfg }; }

/** What the claim path needs, without building the whole snapshot: whether the governor is on, the budget, and whether a run's worker limit is soft. */
export function capacityNow(): { enabled: boolean; budget: number; softRunCap: boolean } {
  return { enabled: state.cfg.enabled, budget: state.budget, softRunCap: state.cfg.softRunCap };
}

export function capacitySnapshot() {
  return {
    enabled: state.cfg.enabled, budget: state.budget, used: state.used, headroom: Math.max(0, state.budget - state.used),
    by_class: { ...state.byClass }, reason: state.reason, changed_at: state.changedAt ? new Date(state.changedAt).toISOString() : null,
    signals: state.signals, config: { min: state.cfg.min, max: state.cfg.max, soft_run_cap: state.cfg.softRunCap },
    weights: WEIGHT, recent_changes: state.history.slice(-10),
  };
}

/** Operator change at run time (kept until the engine restarts). */
export function setCapacity(patch: Partial<Pick<CapacityConfig, 'enabled' | 'min' | 'max' | 'softRunCap'>> & { budget?: number }): void {
  const c = state.cfg;
  if (typeof patch.enabled === 'boolean') c.enabled = patch.enabled;
  if (typeof patch.softRunCap === 'boolean') c.softRunCap = patch.softRunCap;
  if (Number.isFinite(patch.min)) c.min = Math.max(1, Math.round(patch.min!));
  if (Number.isFinite(patch.max)) c.max = Math.max(c.min, Math.round(patch.max!));
  if (Number.isFinite(patch.budget)) setBudget(Math.round(patch.budget!), 'set by an operator');
  else setBudget(state.budget, state.reason);
}

function setBudget(to: number, reason: string): void {
  const clamped = Math.min(state.cfg.max, Math.max(state.cfg.min, to));
  if (clamped !== state.budget) {
    if (clamped < state.budget && reason.includes('timed out')) state.lastShrinkAt = Date.now();
    state.history.push({ at: new Date().toISOString(), from: state.budget, to: clamped, reason });
    if (state.history.length > 50) state.history.shift();
    state.changedAt = Date.now();
  }
  state.budget = clamped; state.reason = reason;
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;

let lastCpu: { idle: number; total: number } | null = null;
/** Share of processor time in use since the last call (null the first time). Inside the Docker VM this is the whole machine, not just this container. */
function cpuBusy(): number | null {
  let idle = 0, total = 0;
  for (const c of cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
  const prev = lastCpu; lastCpu = { idle, total };
  if (!prev || total <= prev.total) return null;
  return Math.min(1, Math.max(0, 1 - (idle - prev.idle) / (total - prev.total)));
}

/** Readings from the machine and the database. */
async function readSignals(q: Query, budget: number): Promise<Signals & { byClass: Record<WeightClass, number> }> {
  const loadPerCore = loadavg()[0]! / Math.max(1, cpus().length);
  const cpu = cpuBusy();
  const { rows: used } = await q(
    `SELECT w, count(*)::int AS n FROM (SELECT ${executionWeightSql('e')} AS w FROM executions e WHERE e.status IN ('running','preparing')) x GROUP BY w`
  );
  const byClass: Record<WeightClass, number> = { light: 0, medium: 0, heavy: 0 };
  let total = 0;
  for (const r of used) { byClass[weightClassOf(Number(r.w))] += Number(r.n); total += Number(r.w) * Number(r.n); }
  const { rows: res } = await q(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'timed_out' OR (status <> 'passed' AND message ~* 'timeout|timed out|ETIMEDOUT|ECONNRESET|target closed|browser has been closed|fetch failed'))::int AS timed_out
       FROM execution_results WHERE created_at > now() - interval '5 minutes' AND status NOT IN ('skipped','blocked','cancelled')`
  );
  const total5 = Number(res[0]?.total || 0);
  const { rows: wait } = await q(`SELECT EXISTS (SELECT 1 FROM executions WHERE status = 'queued' AND COALESCE((metadata->>'weight')::int, 1) > $1) AS blocked`, [Math.max(0, budget - total)]);
  return { loadPerCore, cpu, results: total5, timeoutShare: total5 ? Number(res[0]?.timed_out || 0) / total5 : 0, used: total, byClass, blocked: wait[0]?.blocked === true };
}

/** One look at the machine and one adjustment of the budget. Exported so a test or an operator can drive it. */
export async function capacityTick(q: Query): Promise<void> {
  const s = await readSignals(q, state.budget);
  state.used = s.used; state.byClass = s.byClass;
  state.signals = { loadPerCore: s.loadPerCore, cpu: s.cpu, timeoutShare: s.timeoutShare, results: s.results, used: s.used, blocked: s.blocked, sinceShrinkMs: state.lastShrinkAt ? Date.now() - state.lastShrinkAt : undefined };
  if (!state.cfg.enabled) return;
  const next = nextBudget(state.budget, state.signals, state.cfg);
  setBudget(next.budget, next.reason);
}

/** Looks every `everyMs` and keeps the budget current; also stamps a weight on queued executions that have none. Returns a stopper. */
export function startCapacityLoop(q: Query, everyMs = 30_000, log?: (msg: string, extra?: object) => void): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    const before = state.budget;
    try {
      await capacityTick(q);
      await q(
        `UPDATE executions x SET metadata = x.metadata || jsonb_build_object('weight', w.weight,
                'weight_class', CASE WHEN w.weight <= 2 THEN 'light' WHEN w.weight <= 4 THEN 'medium' ELSE 'heavy' END)
           FROM (SELECT s.id, ${executionWeightSql('s')} AS weight FROM executions s
                  WHERE s.status = 'queued' AND NOT s.metadata ? 'weight' ORDER BY s.created_at LIMIT 2000 FOR UPDATE SKIP LOCKED) w
          WHERE x.id = w.id AND x.status = 'queued'`
      );
      if (state.budget !== before) log?.('capacity budget changed', { from: before, to: state.budget, reason: state.reason, used: state.used });
    } catch (err) { log?.('capacity tick failed', { err: String((err as Error)?.message ?? err) }); }
    finally { busy = false; }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
