/**
 * The Overview's health charts (GET /api/v1/ui/overview-insights):
 *   1. pass_history    how many of each case's last 10 runs passed, as a share of the cases that have run (with the running total from 10 down)
 *   2. failure_reasons why the cases that fail now fail, grouped by cause, with the most common messages of each
 *   3. skipped         the skipped cases grouped by what each is waiting for, and what clears it
 *   4. worker_usage    the last 24 hours in half-hours: how much of the workers' time had work on it
 * The grouping and arithmetic are pure functions (tests/overview-insights.test.ts); the SQL only fetches rows.
 */

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;

// ---- 1. pass history ---------------------------------------------------------------------------------------------------------------

export interface PassBucket { passes: number; cases: number; share: number; at_least_share: number }
export interface PassHistory {
  total_cases: number;
  /** Cases with at least one run that had a verdict (passed, failed, errored or timed out). */
  ran: number;
  never_run: number;
  /** Of the cases that ran: those with fewer than 10 runs so far (their count is of the runs they have). */
  fewer_than_10_runs: number;
  /** Cases whose every run on record passed. */
  every_run_passed: number;
  /** Cases that failed at least once in their last 10 runs while the latest passed: flaky. */
  flaky: number;
  /** From 10 passes down to 0; `share` is the part of the cases that ran with exactly that many, `at_least_share` with that many or more. */
  buckets: PassBucket[];
}

export function bucketPassHistory(rows: { passes: number; runs: number; latest_passed?: boolean }[], totalCases: number): PassHistory {
  const ran = rows.filter((r) => r.runs > 0);
  const counts = new Array<number>(11).fill(0);
  for (const r of ran) { const i = Math.min(10, Math.max(0, r.passes)); counts[i] = (counts[i] ?? 0) + 1; }
  let running = 0;
  const buckets: PassBucket[] = [];
  for (let p = 10; p >= 0; p--) {
    running += counts[p]!;
    buckets.push({ passes: p, cases: counts[p]!, share: ran.length ? counts[p]! / ran.length : 0, at_least_share: ran.length ? running / ran.length : 0 });
  }
  return {
    total_cases: totalCases,
    ran: ran.length,
    never_run: Math.max(0, totalCases - ran.length),
    fewer_than_10_runs: ran.filter((r) => r.runs < 10).length,
    every_run_passed: ran.filter((r) => r.passes === r.runs).length,
    flaky: ran.filter((r) => r.passes < r.runs && r.runs >= 3 && r.latest_passed).length,
    buckets,
  };
}

// ---- 2. failure reasons ------------------------------------------------------------------------------------------------------------

/** Plain-language names for the failure classifications. */
export const REASON_TEXT: Record<string, { label: string; plain: string }> = {
  assertion_failure: { label: 'The app answered, but not as expected', plain: 'The page or service responded, and what came back did not match what the case checks.' },
  timeout: { label: 'Took too long', plain: 'A page, a sign-in or a step did not finish in time. Often the machine being too busy, sometimes a real slowness.' },
  script_problem: { label: "The case's own steps are broken", plain: 'The steps of the case no longer fit the screen or file they drive.' },
  network_failure: { label: 'Could not reach the app', plain: 'The connection to the application was refused or dropped.' },
  target_unreachable: { label: 'The app under test is not reachable', plain: 'The application the case tests did not answer at all.' },
  infrastructure_failure: { label: 'Test machine problem', plain: 'A worker, browser or container failed, not the application.' },
  environment_problem: { label: 'The environment was not ready', plain: 'Something the environment must provide (a service, a setting) was missing or restarting.' },
  authentication_problem: { label: 'Sign-in was refused', plain: 'The test user could not sign in, for example too many sign-ins at once.' },
  test_data_problem: { label: 'The data the case needs is missing', plain: 'The data the case relies on is absent or has changed.' },
  application_defect: { label: 'A real defect in the app', plain: 'The application behaves wrongly; the fix belongs to the application.' },
  dependency_failure: { label: 'Something it depends on failed', plain: 'A service or step the case relies on failed first.' },
  deployment_problem: { label: 'The build was not deployed correctly', plain: 'The version under test was not running as it should.' },
  cleanup_failure: { label: 'Could not clean up afterwards', plain: 'The checks ran, but the case could not tidy up what it created.' },
  atomic_contract_violation: { label: 'The case does more than one thing', plain: 'The case breaks the one-case-one-check rule.' },
  unknown: { label: 'Not classified yet', plain: 'The failure has not been given a cause yet.' },
};

export interface FailureReason { key: string; label: string; plain: string; cases: number; share: number; examples: { text: string; cases: number }[] }

/** `rows`: one per (classification, message pattern) with the number of failing cases. Groups them by classification; the biggest `top` stay, the rest fold into "Other". */
export function groupFailureReasons(rows: { cls: string | null; msg: string; n: number }[], top = 7): { failing: number; reasons: FailureReason[] } {
  const by = new Map<string, { cases: number; examples: { text: string; cases: number }[] }>();
  let failing = 0;
  for (const r of rows) {
    const key = r.cls && REASON_TEXT[r.cls] ? r.cls : 'unknown';
    const g = by.get(key) || { cases: 0, examples: [] };
    g.cases += r.n; failing += r.n;
    if (r.msg) g.examples.push({ text: r.msg, cases: r.n });
    by.set(key, g);
  }
  const all = [...by.entries()].sort((a, b) => b[1].cases - a[1].cases).map(([key, g]): FailureReason => ({
    key, ...REASON_TEXT[key]!, cases: g.cases, share: failing ? g.cases / failing : 0,
    examples: g.examples.sort((a, b) => b.cases - a.cases).slice(0, 3),
  }));
  if (all.length <= top) return { failing, reasons: all };
  const rest = all.slice(top);
  const other = rest.reduce((n, r) => n + r.cases, 0);
  return { failing, reasons: [...all.slice(0, top), { key: 'other', label: 'Other causes', plain: `${rest.length} smaller causes.`, cases: other, share: failing ? other / failing : 0, examples: [] }] };
}

// ---- 3. skipped cases and what they wait for ----------------------------------------------------------------------------------------------

export interface SkipGroup { key: string; label: string; clears: string; owner: 'engine' | 'application' | 'you'; cases: number; examples: string[] }

/** What a skipped case was waiting for, from the reason the SIT run records (`— skipped: <reason>`), or from the engine's own messages. */
const SKIP_KINDS: { key: string; test: RegExp; label: string; clears: string; owner: SkipGroup['owner'] }[] = [
  { key: 'no_browser', test: /browser is not installed on this worker/i, label: 'Skipped by a worker that had no browser (old result)', clears: 'Run it again: every worker has a browser now. These come first.', owner: 'engine' },
  { key: 'no_model', test: /no agent model is configured|E2E_MODEL_BASE_URL/i, label: 'Needs an AI model set up on a worker', clears: 'Set E2E_MODEL_BASE_URL (and its key) on at least one worker.', owner: 'you' },
  { key: 'known_defect', test: /known defect:|\bTODO\b/i, label: 'A known defect in the application', clears: 'Passes once the application fixes the defect it is tracked under.', owner: 'application' },
  { key: 'signin', test: /cannot sign in|cannot create a throwaway user|operator cannot/i, label: 'Needs the test operator to sign in and create a throwaway user', clears: 'The stack must let the SIT operator sign in and create users; check the operator account and sign-in limits.', owner: 'engine' },
  { key: 'seed', test: /not seeded|seed-user|is not set|provision|SIT_[A-Z_]+/i, label: 'Needs a seeded account or a setting', clears: 'Seed the account or set the named setting on the stack.', owner: 'you' },
  { key: 'service', test: /not reachable|not deployed|no desk is reachable|is not running|not available on this stack/i, label: 'Needs a service that is not running on this stack', clears: 'Start or deploy the named service, or point the case at one that runs.', owner: 'you' },
  { key: 'https', test: /HSTS|plain HTTP|over HTTPS|TLS|freshly installed kit|SIT_EXPECT_NO_DEFAULT/i, label: 'Applies only to another kind of stack (HTTPS edge or a fresh install)', clears: 'Runs on a stack that has that edge or a fresh install; here it correctly stays skipped.', owner: 'you' },
  { key: 'limit', test: /request limit|not block one address|was not locked|fixed, so update/i, label: 'A limit or behaviour the stack does not show', clears: 'Needs the matching setting on the stack, or the case updated if the behaviour was fixed.', owner: 'application' },
];
export const SKIP_UNRECORDED: Omit<SkipGroup, 'cases' | 'examples'> = { key: 'unrecorded', label: 'Reason not recorded (an older result)', clears: 'Run it again: skipped results now say what they were waiting for.', owner: 'engine' };
export const SKIP_OTHER: Omit<SkipGroup, 'cases' | 'examples'> = { key: 'other', label: 'Another reason', clears: 'See the reason on the case.', owner: 'engine' };

/** The group a skipped result belongs to. A result that only carries the test name (no "skipped:" reason, no engine message) is "not recorded". */
export function skipKindOf(message: string | null | undefined): Omit<SkipGroup, 'cases' | 'examples'> {
  const m = String(message ?? '');
  for (const k of SKIP_KINDS) if (k.test.test(m)) return { key: k.key, label: k.label, clears: k.clears, owner: k.owner };
  return /— skipped:|^Skipped:/i.test(m) ? SKIP_OTHER : SKIP_UNRECORDED;
}

export function groupSkipped(rows: { key: string; message: string | null }[]): { total: number; groups: SkipGroup[] } {
  const by = new Map<string, SkipGroup>();
  for (const r of rows) {
    const k = skipKindOf(r.message);
    const g = by.get(k.key) || { ...k, cases: 0, examples: [] };
    g.cases++; if (g.examples.length < 3) g.examples.push(r.key);
    by.set(k.key, g);
  }
  return { total: rows.length, groups: [...by.values()].sort((a, b) => b.cases - a.cases) };
}

// ---- 4. worker usage over the last 24 hours -------------------------------------------------------------------------------------------------

export interface UsageBucket { at: string; minutes: number; busy_avg: number; utilisation: number; results: number; passed: number }
export interface WorkerUsage {
  fleet: number; bucket_minutes: number; buckets: UsageBucket[];
  /** Busy worker time over all worker time in the window. */
  avg_utilisation: number; avg_busy: number; peak: UsageBucket | null; quiet_hours: number;
}

/** `rows`: per half-hour the seconds of the bucket that has passed, the worker-seconds that had an execution on them and the results written. */
export function summariseUsage(rows: { at: string; secs: number; busy_secs: number; results: number; passed: number }[], fleet: number, bucketMinutes = 30): WorkerUsage {
  const f = Math.max(1, fleet);
  const buckets = rows.map((r): UsageBucket => {
    const secs = Math.max(1, Number(r.secs));
    const busyAvg = Math.min(f, Number(r.busy_secs) / secs);
    return { at: r.at, minutes: Math.round(secs / 60), busy_avg: busyAvg, utilisation: busyAvg / f, results: Number(r.results), passed: Number(r.passed) };
  });
  const totalSecs = rows.reduce((n, r) => n + Math.max(1, Number(r.secs)), 0);
  const busySecs = buckets.reduce((n, b, i) => n + b.busy_avg * Math.max(1, Number(rows[i]!.secs)), 0);
  const peak = buckets.reduce<UsageBucket | null>((p, b) => (!p || b.utilisation > p.utilisation ? b : p), null);
  return {
    fleet: f, bucket_minutes: bucketMinutes, buckets,
    avg_utilisation: totalSecs ? busySecs / totalSecs / f : 0,
    avg_busy: totalSecs ? busySecs / totalSecs : 0,
    peak,
    quiet_hours: buckets.filter((b) => b.utilisation < 0.1).length * bucketMinutes / 60,
  };
}

// ---- fetching ----------------------------------------------------------------------------------------------------------------------------

const VERDICT = `('passed','failed','error','timed_out')`;
const FAILED = `('failed','error','timed_out')`;

export async function computeOverviewInsights(q: Query, caseIds: string[], envId: string | null) {
  const [hist, fail, skip, fleetRow, usage] = await Promise.all([
    caseIds.length ? q(
      `SELECT l.passes, l.runs, l.latest_passed FROM test_cases tc
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE s.status = 'passed')::int AS passes, count(*)::int AS runs, COALESCE(bool_or(s.status = 'passed') FILTER (WHERE s.rn = 1), false) AS latest_passed
           FROM (SELECT er.status, row_number() OVER (ORDER BY er.created_at DESC) AS rn
                   FROM execution_results er JOIN executions ex ON ex.id = er.execution_id
                  WHERE er.test_case_id = tc.id AND ($2::uuid IS NULL OR ex.environment_id = $2::uuid) AND er.status IN ${VERDICT}
                  ORDER BY er.created_at DESC LIMIT 10) s) l ON true
       WHERE tc.id = ANY($1::uuid[])`, [caseIds, envId]) : Promise.resolve({ rows: [] as any[] }),
    caseIds.length ? q(
      `WITH latest AS (
         SELECT DISTINCT ON (er.test_case_id) er.test_case_id, er.status, er.classification, er.message
           FROM execution_results er JOIN executions ex ON ex.id = er.execution_id
          WHERE er.test_case_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR ex.environment_id = $2::uuid)
          ORDER BY er.test_case_id, er.created_at DESC)
       SELECT classification::text AS cls,
              left(regexp_replace(regexp_replace(split_part(COALESCE(message, ''), E'\\n', 1), '[0-9]+', '#', 'g'), '\\s+', ' ', 'g'), 120) AS msg,
              count(*)::int AS n
         FROM latest WHERE status IN ${FAILED} GROUP BY 1, 2`, [caseIds, envId]) : Promise.resolve({ rows: [] as any[] }),
    caseIds.length ? q(
      `SELECT tc.key, l.message FROM test_cases tc
       JOIN LATERAL (SELECT er.status, er.message FROM execution_results er JOIN executions ex ON ex.id = er.execution_id
                      WHERE er.test_case_id = tc.id AND ($2::uuid IS NULL OR ex.environment_id = $2::uuid)
                      ORDER BY er.created_at DESC LIMIT 1) l ON l.status IN ('skipped','blocked')
       WHERE tc.id = ANY($1::uuid[]) AND tc.suspended_at IS NULL ORDER BY tc.key`, [caseIds, envId]) : Promise.resolve({ rows: [] as any[] }),
    q(`SELECT count(*)::int AS fleet FROM workers WHERE last_heartbeat > now() - interval '2 minutes'`),
    q(
      `WITH b AS (
         SELECT s AS start_at, LEAST(s + interval '30 minutes', now()) AS stop_at
           FROM generate_series(to_timestamp(floor(extract(epoch FROM now()) / 1800) * 1800) - interval '23 hours 30 minutes',
                                to_timestamp(floor(extract(epoch FROM now()) / 1800) * 1800), interval '30 minutes') s)
       SELECT b.start_at AS at, extract(epoch FROM b.stop_at - b.start_at)::float AS secs,
              COALESCE((SELECT sum(extract(epoch FROM LEAST(COALESCE(e.finished_at, now()), b.stop_at) - GREATEST(e.started_at, b.start_at)))
                          FROM executions e WHERE e.worker_id IS NOT NULL AND e.started_at IS NOT NULL
                           AND e.started_at < b.stop_at AND COALESCE(e.finished_at, now()) > b.start_at), 0)::float AS busy_secs,
              (SELECT count(*)::int FROM execution_results r WHERE r.created_at >= b.start_at AND r.created_at < b.stop_at) AS results,
              (SELECT count(*)::int FROM execution_results r WHERE r.created_at >= b.start_at AND r.created_at < b.stop_at AND r.status = 'passed') AS passed
         FROM b ORDER BY b.start_at`),
  ]);

  const usageRows = usage.rows.map((r) => ({ at: new Date(r.at).toISOString(), secs: Number(r.secs), busy_secs: Number(r.busy_secs), results: Number(r.results), passed: Number(r.passed) }));
  const fleet = Math.max(Number(fleetRow.rows[0]?.fleet || 0), Math.ceil(Math.max(0, ...usageRows.map((r) => r.busy_secs / Math.max(1, r.secs)))));
  return {
    generated_at: new Date().toISOString(),
    pass_history: bucketPassHistory(hist.rows.map((r) => ({ passes: Number(r.passes || 0), runs: Number(r.runs || 0), latest_passed: !!r.latest_passed })), caseIds.length),
    failure_reasons: groupFailureReasons(fail.rows.map((r) => ({ cls: r.cls, msg: String(r.msg || ''), n: Number(r.n) }))),
    skipped: groupSkipped(skip.rows.map((r) => ({ key: String(r.key), message: r.message }))),
    worker_usage: summariseUsage(usageRows, fleet),
  };
}
