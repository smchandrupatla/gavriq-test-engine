/** QA reviews run after evidence is stored. Never send raw logs to a publisher. */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export type Observation = {
  peer_reviewed?: boolean;
  status: string;
  message?: string | null;
  /** The server delegates a digest instead of raw failure text. */
  fingerprint?: string | null;
  classification?: string | null;
  execution_key?: string;
  result_id?: string;
  execution_id?: string;
  duration_ms?: number | null;
  evidence?: { type: string; hash: string | null }[];
  failed_step?: number | null;
  http_status?: number | null;
};

type Definition = {
  missing_objective?: boolean;
  description?: string;
  steps?: Record<string, unknown>[];
  script?: string;
  validation_rules?: Record<string, unknown>;
  assertions?: unknown[];
  expected_results?: string;
};
export type ReviewInput = {
  result_id: string;
  lease: string;
  definition: Definition;
  current: Observation;
  history: Observation[];
  context?: { application:string; revision:string; require_evidence:boolean; guidance:string[];
    readings:Array<{kind:string;path:string;line:number;extract:string}> };
};

/** Both execution and review require the same application onboarding. */
export function hasGuidance(context:ReviewInput['context']) {
  return !!context?.revision && !!context.application && !!context.guidance?.length &&
    ['rules','charter','playbook','business','features','quality','regulations'].every(kind=>
      context.readings?.some(s=>s.kind===kind && s.path && s.extract.trim()));
}

const fail = (r: Observation) => ['failed', 'error', 'timed_out'].includes(r.status);
export function normalizeFailure(message: unknown): string {
  // Assertion values, routes and business query parameters may be case sensitive.
  return String(message || '')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b\d{4}-\d\d-\d\d[t ]\d\d:\d\d:\d\d(?:\.\d+)?(?:z|[+-]\d\d:\d\d)?/gi, '<time>')
    .replace(/([?&](?:access_token|token|key|signature|session|nonce|timestamp|trace_id)=)[^&\s]*/gi,'$1<volatile>')
    .replace(/\bBearer\s+\S+/gi,'Bearer <redacted>')
    .replace(/\/\d+(?=\/|\b)/g, '/<id>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?)\b/g, '<duration>')
    .replace(/\s+/g, ' ').trim();
}

export function assessCase(tc: Definition): string[] {
  const notes: string[] = [];
  const steps = Array.isArray(tc?.steps) ? tc.steps : [];
  if (tc.missing_objective) notes.push('Add a one-sentence objective naming the user, the action and the expected result.');
  if (steps.some(s=>s.status_only)) notes.push('For a successful GET, check a required field or page landmark as well as HTTP 200 so a sign-in page cannot pass.');
  if (!tc?.description?.trim()) notes.push('Test quality suggestion: add a clear description of the behavior this case protects.');
  if (!steps.length && !tc?.script?.trim()) notes.push('Document the test procedure. This case has no steps or script.');
  if (!tc?.script && !tc?.expected_results && !tc?.assertions?.length &&
      !Object.keys(tc?.validation_rules || {}).length &&
      !steps.some(s => Object.keys(s || {}).some(k => /^(expect|assert|validate)/i.test(k)) || /^assert|^expect/.test(String(s?.action)))) {
    notes.push('Specify the expected outcome and add a check that would fail if the behavior changed.');
  }
  if (steps.some(s => ['sleep', 'waitForTimeout'].includes(String(s?.action)))) {
    notes.push('Replace fixed waits with a check for the expected state to reduce timing failures.');
  }
  return notes;
}

const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export function signature(r: Observation) {
  if (r.fingerprint!==undefined) return fail(r) ? r.fingerprint : null;
  // Keep status codes, endpoints and assertion values. Empty messages have no match.
  const msg = normalizeFailure(r.message);
  return msg && fail(r) ? digest(JSON.stringify([r.status, r.classification || 'unknown', msg])) : null;
}

function matchFailures(current: Observation, history: Observation[]) {
  const key = signature(current);
  return history.filter(h => key && signature(h) === key &&
    (!current.failed_step || !h.failed_step || current.failed_step === h.failed_step) &&
    (!current.http_status || !h.http_status || current.http_status === h.http_status));
}

export function compareFailure(result: Observation, history: Observation[]): string[] {
  if (!fail(result)) return [];
  if (!signature(result)) return ['The result has no error message. Inspect the evidence before grouping it with another failure.'];
  const matches = matchFailures(result, history);
  if (!matches.length) return [history.length
    ? 'No matching failure in the sampled runs. This may be a new issue.'
    : 'No earlier results were found on this environment.'];
  const keys = [...new Set(matches.map(m => m.execution_key).filter(Boolean))].slice(0, 5);
  return ['The error matches ' + matches.length + ' prior failed result' + (matches.length===1 ? '' : 's') +
    (keys.length ? ' in ' + keys.join(', ') + (matches.length>keys.length ? ' and others' : '') : '') + '.'];
}

export const findingSchema = z.object({
  outcome: z.enum(['repeat', 'unmatched', 'insufficient', 'passed', 'inconclusive']),
  confidence: z.enum(['high', 'medium', 'unknown']),
  summary: z.string().max(2000),
  observation: z.string().max(500),
  quality_reference:z.object({path:z.string().max(500),line:z.number().int().positive()}).optional(),
  next_step: z.string().max(500),
  suggestions: z.array(z.string().max(500)).max(10),
  compared: z.number().int().min(0).max(12),
  failures: z.number().int().min(0).max(12),
  baseline_ms: z.number().nonnegative().nullable(),
  failed_step: z.number().int().positive().nullable(),
  http_status: z.number().int().nullable(),
  matches: z.array(z.object({
    execution_id: z.string().uuid(), execution_key: z.string().max(300), result_id: z.string().uuid(),
    identical_evidence: z.boolean(), same_step: z.boolean(),
  })).max(12),
});
export type Finding = z.infer<typeof findingSchema>;

const guidance: Record<string, string> = {
  environment_problem: 'Check environment readiness and the deployment before rerunning.',
  infrastructure_failure: 'Check worker and evidence storage health before rerunning.',
  authentication_problem: 'Check the required authentication method, test identity and session validity before rerunning.',
  test_data_problem: 'Verify fixture setup and cleanup on this environment.',
  script_problem: 'Review the failing step against the current application behavior.',
  timeout: 'Compare step latency with the configured deadline before changing the timeout.',
  cleanup_failure: 'Check for leftover test data before repeating the case.',
  application_defect: 'Compare the observed behavior with the acceptance criteria and the last passing build.',
};

function identicalEvidence(a:Observation,b:Observation) {
  const hashes=(r:Observation)=>(r.evidence||[]).map(e=>e.hash?e.type+':'+e.hash:'').sort();
  const x=hashes(a),y=hashes(b);
  return x.length>0&&x.length===y.length&&x.every((v,i)=>!!v&&v===y[i]);
}

export function review({ current: r, history, definition, context }: ReviewInput): Finding {
  const suggestions = assessCase(definition);
  const quality=context?.readings.find(s=>s.kind==='quality');
  const failed = history.filter(fail).length;
  const times = history.filter(h => h.status === 'passed' && Number(h.duration_ms) > 0)
    .map(h => h.duration_ms!).sort((a,b) => a-b);
  const mid = Math.floor(times.length / 2);
  const baseline = times.length >= 3 ? (times[mid]! + times[times.length - 1 - mid]!) / 2 : null;
  if (baseline && Number(r.duration_ms) >= Math.max(2 * baseline, baseline + 1000)) {
    suggestions.push('Inspect the slowest step. Duration is at least twice the median of recent passes (' + baseline + ' ms).');
  }
  if (failed && times.length) suggestions.push('The case has both passes and failures. Compare build, data and timing before assuming it is flaky.');
  if (!r.evidence?.length && (fail(r) || r.status === 'passed')) suggestions.push('Capture a log or screenshot for this outcome.');
  if (context?.require_evidence && fail(r) && !r.evidence?.length) {
    suggestions.unshift('Application rules require evidence before a change can be proposed. Collect the missing proof first.');
  }
  const matched=matchFailures(r,history);
  const peers=matched.filter(h=>h.peer_reviewed);
  if (peers.length) suggestions.unshift('Another worker reproduced this failure on the same case revision. Compare the matching step and evidence before changing the assertion.');
  const matches = matched.map(h => ({
    execution_id: h.execution_id!, execution_key: h.execution_key!, result_id: h.result_id!,
    identical_evidence: identicalEvidence(r,h),
    same_step: !!r.failed_step && r.failed_step === h.failed_step,
  }));
  const outcome = !fail(r) ? (r.status === 'passed' ? 'passed' : 'inconclusive')
    : matches.length ? 'repeat' : !history.length || !signature(r) ? 'insufficient' : 'unmatched';
  return {
    ...(quality?{quality_reference:{path:quality.path,line:quality.line}}:{}),
    outcome, confidence: matches.some((m,i) => m.identical_evidence ||
      (m.same_step && !!r.evidence?.length && !!matched[i]?.evidence?.length &&
        !!r.http_status && r.http_status===matched[i]?.http_status)) ? 'high' : matches.length ? 'medium' : 'unknown',
    summary: compareFailure(r, history)[0] || (r.status === 'passed' ? 'The case passed.' : 'No pass or failure verdict.'),
    observation: [r.classification?.replaceAll('_',' '), r.failed_step && 'Recorded failure at step ' + r.failed_step,
      r.http_status && 'HTTP ' + r.http_status, (r.evidence?.length || 0) + (r.evidence?.length===1?' evidence item':' evidence items')].filter(Boolean).join(' · '),
    next_step: r.status === 'passed' ? '' : guidance[r.classification || ''] ||
      (r.http_status && r.http_status>=500
        ? 'Check the server logs at the recorded request time. Compare the failing request with the most recent successful one before changing the test.'
        : 'Compare expected and actual results in the recorded steps.'),
    failed_step: r.failed_step || null, http_status: r.http_status || null,
    suggestions:suggestions.slice(0,10), compared: history.length, failures: failed, baseline_ms: baseline, matches,
  };
}

export function reviewBatch(items: ReviewInput[]) {
  return items.map(item => {
    if (!item.context || !hasGuidance(item.context)) throw new Error('Missing application guidance');
    return {result_id:item.result_id,lease:item.lease,revision:item.context.revision,finding:review(item)};
  });
}
