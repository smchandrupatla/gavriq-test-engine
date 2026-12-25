/**
 * Case files that switch a setting for a whole Sand Bench tenant, and so must run alone on their environment.
 *
 * "Require authenticator" is tenant-wide: while it is On, every account without an authenticator, each engine
 * worker's operator and administrator account included, signs in to "enrolment required" and no session.
 * On 2026-12-25 four cases of file 86 ran at once on different workers, their On/Off switches raced, and the
 * last one left it On: all 20 workers stopped taking work for an hour. Other cases running beside such a case
 * fail for the same reason (their throwaway users cannot sign in), so the rule holds against every execution
 * on the environment, not only other SIT files.
 *
 * tests/tenant-wide-cases.test.ts keeps this list in step with the case files that switch the requirement On.
 */
export const TENANT_WIDE_CASE_FILES = [
  '86-pentest-authenticator.sit.ts',
  '188-authenticator-one-page-signin.sit.ts',
  '189-authenticator-signup-pending.sit.ts',
  '191-authenticator-admin-switch-reset.sit.ts',
  '193-selenium-authenticator-screens.sit.ts',
  '212-password-reset-second-factor.sit.ts',
] as const;

/** A queued tenant-wide execution that has waited this long holds new work back on its environment, so it can start. */
export const HOLD_AFTER_SECONDS = 180;
/** ...and stops holding it back after this long, so a tenant-wide execution no worker takes cannot stop its environment for good. */
export const HOLD_UNTIL_SECONDS = 1800;

/** SQL: the test case `tc` belongs to a tenant-wide case file. The names are constants, never input. */
export function tenantWideCaseSql(tc: string): string {
  return `(${tc}.script LIKE ANY (ARRAY[${TENANT_WIDE_CASE_FILES.map((f) => `'%${f}%'`).join(', ')}]))`;
}

/** SQL: the execution `q` holds at least one tenant-wide case. */
export function tenantWideExecutionSql(q: string): string {
  return `EXISTS (SELECT 1 FROM test_cases twc WHERE twc.id = ANY(${q}.test_case_ids) AND ${tenantWideCaseSql('twc')})`;
}

/** SQL: the queued execution `q` is tenant-wide and has waited long enough to hold new work back on its environment. */
export function holdingSql(q: string): string {
  return `(${q}.status = 'queued' AND ${q}.created_at < now() - interval '${HOLD_AFTER_SECONDS} seconds'
           AND ${q}.created_at > now() - interval '${HOLD_UNTIL_SECONDS} seconds' AND ${tenantWideExecutionSql(q)})`;
}

/** The engine's decision, for an execution about to start, given what runs on its environment. */
export function tenantWideAdmission(input: {
  tenantWide: boolean;
  runningOnEnvironment: number;
  tenantWideRunning: boolean;
  /** A tenant-wide execution other than this one is holding the environment (holdingSql). */
  otherHolding: boolean;
}): 'start' | 'wait' {
  if (input.tenantWide) return input.runningOnEnvironment === 0 ? 'start' : 'wait';
  if (input.tenantWideRunning || input.otherHolding) return 'wait';
  return 'start';
}
