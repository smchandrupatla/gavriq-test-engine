/**
 * Case files that switch a setting for a whole Sand Bench tenant, and so must run alone on their environment.
 *
 * "Require authenticator" is tenant-wide: while it is On, every account without an authenticator, each engine
 * worker's operator and administrator account included, signs in to "enrolment required" and no session.
 * On 2026-12-25 four cases of file 86 ran at once on different workers, their On/Off switches raced, and the
 * last one left it On: all 20 workers stopped taking work for an hour. Other cases running beside such a case
 * fail for the same reason (their throwaway users cannot sign in), so the rule holds against every execution
 * on the environment, not only other SIT files. Nothing is held back for a waiting one: on 2026-12-27 a hold for two
 * waiting tenant-wide parts left 19 of 20 workers idle behind one long part. A waiting one starts when its environment
 * is empty, which it is at the end of a run at the latest.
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

/** SQL: the test case `tc` belongs to a tenant-wide case file. The names are constants, never input. */
export function tenantWideCaseSql(tc: string): string {
  return `(${tc}.script LIKE ANY (ARRAY[${TENANT_WIDE_CASE_FILES.map((f) => `'%${f}%'`).join(', ')}]))`;
}

/** SQL: the execution `q` holds at least one tenant-wide case. */
export function tenantWideExecutionSql(q: string): string {
  return `EXISTS (SELECT 1 FROM test_cases twc WHERE twc.id = ANY(${q}.test_case_ids) AND ${tenantWideCaseSql('twc')})`;
}

/** The engine's decision, for an execution about to start, given what runs on its environment. */
export function tenantWideAdmission(input: {
  tenantWide: boolean;
  runningOnEnvironment: number;
  tenantWideRunning: boolean;
}): 'start' | 'wait' {
  if (input.tenantWide) return input.runningOnEnvironment === 0 ? 'start' : 'wait';
  if (input.tenantWideRunning) return 'wait';
  return 'start';
}
