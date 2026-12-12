/**
 * Failure classifications a result may carry, and the guard that keeps a stray value from hanging an execution.
 *
 * execution_results.classification is the Postgres enum failure_classification (db/schema.sql). A worker that reports
 * a value outside it used to make POST /api/v1/executions/:id/results answer 500; the worker retries a failed post,
 * so the execution never finished and every run queued behind it stalled (2026-12-07, Render: a browser case skipped
 * with the classification "environment"). Maintenance: when you add a value to the enum in schema.sql, add it here;
 * tests/worker-classification-enum.test.ts fails if the two lists differ.
 */

/** Every value of the failure_classification enum, as the database ends up with it. */
export const FAILURE_CLASSIFICATIONS = [
  'application_defect', 'assertion_failure', 'environment_problem', 'infrastructure_failure', 'network_failure',
  'authentication_problem', 'test_data_problem', 'script_problem', 'dependency_failure', 'deployment_problem',
  'timeout', 'cleanup_failure', 'unknown', 'atomic_contract_violation', 'target_unreachable',
] as const;

export type FailureClassification = (typeof FAILURE_CLASSIFICATIONS)[number];

const KNOWN: ReadonlySet<string> = new Set(FAILURE_CLASSIFICATIONS);

/** Spellings older workers sent, mapped to the enum value they meant. */
const LEGACY: Readonly<Record<string, FailureClassification>> = {
  environment: 'environment_problem',
  runner_crash: 'infrastructure_failure',
};

/**
 * The enum value to store for what a worker sent: null for nothing, the value itself when the enum has it, the mapped
 * value for a legacy spelling, and "unknown" for anything else, so saving a result never fails on its classification.
 */
export function normaliseClassification(value: unknown): FailureClassification | null {
  if (value === null || value === undefined) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (KNOWN.has(v)) return v as FailureClassification;
  return LEGACY[v] ?? 'unknown';
}
