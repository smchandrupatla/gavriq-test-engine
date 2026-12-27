/** Small checks that keep a run on the right application and in the hands of one worker. */

/**
 * Why these applications may not run on this environment, or null. An environment that names its applications
 * (config.applications, or config.application_key from a target manifest) is for those only; one that names none is open.
 */
export function environmentRefusal(environment: { key: string; config?: any }, applications: string[]): string | null {
  const config = environment.config || {};
  const owners: string[] = Array.isArray(config.applications) && config.applications.length
    ? config.applications.map(String)
    : typeof config.application_key === 'string' && config.application_key ? [config.application_key] : [];
  if (!owners.length) return null;
  const foreign = applications.filter((a) => !owners.includes(a));
  return foreign.length ? `Environment ${environment.key} belongs to ${owners.join(', ')}; it cannot run cases of ${foreign.join(', ')}.` : null;
}

/**
 * True when the caller says which claim it holds (header x-execution-claim) and the execution has since been claimed again
 * or put back in the queue. A worker that was given up for lost can then neither report into nor close the next one's run.
 * A caller that sends no claim (an older worker) is treated as before.
 */
export function claimMismatch(headers: Record<string, unknown>, claimId: string | null | undefined): boolean {
  const mine = headers['x-execution-claim'];
  return typeof mine === 'string' && mine !== '' && mine !== claimId;
}

/**
 * Why a worker's result for this execution is refused (409), or null when it is taken: the execution must still be
 * running (or preparing) and, when the worker says which claim it holds, still be that claim. A run put back in the queue,
 * closed by the reaper or cancelled cannot be written into by the worker that lost it.
 */
export function notHeld(headers: Record<string, unknown>, execution: { status: string; claim_id?: string | null }): string | null {
  if (execution.status === 'cancelled') return 'Execution was cancelled';
  if (execution.status !== 'running' && execution.status !== 'preparing') return `Execution is ${execution.status}, not running`;
  return claimMismatch(headers, execution.claim_id) ? 'The run was handed to another worker' : null;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// A sign-in changes nothing the case is about, so it is not a write: dev-login, session/login, auth/login, token.
const SIGN_IN = /\/(dev-login|login|sign-?in|token)(\?|$)/i;

/**
 * True when an http case sends a POST, PUT, PATCH or DELETE other than a sign-in, in its steps or its cleanup. Decided
 * from what the case sends, never from its tags or safety category. shortcut: UI cases (Playwright, Selenium) count
 * as not writing; mark a UI case that submits a form when one is written for a write-prohibited environment.
 */
export function writesData(c: { steps?: unknown; validation_rules?: any }): boolean {
  const steps = [...(Array.isArray(c.steps) ? c.steps : []), ...(Array.isArray(c.validation_rules?.cleanup_steps) ? c.validation_rules.cleanup_steps : [])];
  return steps.some((s: any) => s && typeof s === 'object' && WRITE_METHODS.has(String(s.method || '').toUpperCase()) && !SIGN_IN.test(String(s.url || '')));
}

/** Why these cases may not run on this environment because they write and it declares write_api: prohibited, or null. */
export function writeRefusal(environment: { key: string; safety_policy?: any }, cases: Array<{ key: string; steps?: unknown; validation_rules?: any }>): string | null {
  if ((environment.safety_policy || {}).write_api !== 'prohibited') return null;
  const writers = cases.filter(writesData).map((c) => c.key);
  return writers.length ? `Environment ${environment.key} prohibits writes (write_api: prohibited); these cases write: ${writers.slice(0, 20).join(', ')}${writers.length > 20 ? ` and ${writers.length - 20} more` : ''}.` : null;
}

/**
 * The same refusal where a worker claims an execution, so it holds whatever route queued it (a run, a schedule, a
 * defect rerun, an application run, SIT). Null when the environment allows writes or none of the cases writes.
 */
export async function claimWriteRefusal(db: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }, environmentId: string | null | undefined, caseIds: string[]): Promise<string | null> {
  if (!environmentId || !caseIds.length) return null;
  const { rows: env } = await db.query('SELECT key, safety_policy FROM environments WHERE id = $1', [environmentId]);
  if (!env[0] || (env[0].safety_policy || {}).write_api !== 'prohibited') return null;
  const { rows } = await db.query('SELECT key, steps, validation_rules FROM test_cases WHERE id = ANY($1::uuid[])', [caseIds]);
  return writeRefusal(env[0], rows);
}
