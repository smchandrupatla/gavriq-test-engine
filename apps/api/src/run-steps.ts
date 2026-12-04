/**
 * The run view of one case result: every step with what was done, what should
 * have happened, what actually happened, the step's status and the evidence
 * captured at that step.
 *
 * Sources, best first:
 *   recorded    the runner's step log stored as evidence (selenium-steps-*.json,
 *               playwright-steps-*.json) or the HTTP transcript (exchanges[])
 *   remarks     the plain-language remarks the runner stored on the result
 *               ("Step 2 — …: done (54 ms).")
 *   definition  only the case's own steps are known; the outcome of the case
 *               as a whole is all that was recorded
 *
 * Pure: the route reads the rows and the step log, this builds the view.
 */
import { narrateStep, performanceStep } from './catalog/plain-language.js';

export type StepStatus = 'passed' | 'failed' | 'not_run' | 'not_recorded';

export interface RunEvidence {
  id?: string;
  evidence_type: string;
  content_type?: string | null;
  size_bytes?: number | string | null;
  storage_key: string;
  metadata?: Record<string, any> | null;
  created_at?: string | Date;
  url?: string | null;
}

export interface RunStep {
  step: number;
  text: string;
  expected: string;
  test_data?: string;
  actual: string;
  status: StepStatus;
  duration_ms?: number;
  evidence: RunEvidence[];
}

export interface StepViewInput {
  /** test_cases.steps (raw or authored plain steps). */
  caseSteps?: unknown;
  executionMethod?: string | null;
  validationRules?: Record<string, any> | null;
  result: { status: string; message?: string | null; remarks?: unknown; duration_ms?: number | null };
  /** Parsed step log (runner JSON) when one was stored. */
  log?: any;
  evidence: RunEvidence[];
}

export interface StepView {
  source: 'recorded' | 'remarks' | 'definition';
  steps: RunStep[];
  /** Evidence of the case as a whole (logs, transcripts, screenshots not tied to a step). */
  evidence: RunEvidence[];
  /** The evidence item the steps were read from, if any. */
  step_log?: RunEvidence | null;
}

const STEP_LOG = /(?:^|\/)(selenium|playwright|e2e)-steps-[^/]*\.json$/;

/** Which stored evidence item holds the step log of a result (null when none). */
export function stepLogOf(evidence: RunEvidence[]): RunEvidence | null {
  return (
    evidence.find((e) => STEP_LOG.test(String(e.storage_key || ''))) ||
    evidence.find((e) => e.evidence_type === 'http_transcript') ||
    null
  );
}

const PASSED = new Set(['passed', 'pass', 'ok']);

function clean(s: unknown, max = 600): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function endDot(s: string): string {
  return !s || /[.!?…"')]$/.test(s) ? s : `${s}.`;
}

/** The case's own steps in plain words. */
function definitionSteps(input: StepViewInput): Array<{ text: string; expected: string; testData?: string }> {
  const raw = Array.isArray(input.caseSteps) ? input.caseSteps : [];
  if (raw.length) return raw.map((s, i) => narrateStep(s, i));
  const method = String(input.executionMethod || '').toLowerCase();
  if (['performance', 'load', 'k6', 'endurance', 'soak'].includes(method) && input.validationRules) {
    return [performanceStep(input.validationRules)];
  }
  return [];
}

interface Recorded {
  step: number;
  text?: string;
  expected?: string;
  actual?: string;
  status: 'passed' | 'failed';
  duration_ms?: number;
}

/** Steps from a stored runner log: browser step log or HTTP transcript. */
function recordedSteps(log: any): Recorded[] {
  if (!log || typeof log !== 'object') return [];
  if (Array.isArray(log.steps)) {
    return log.steps
      .filter((s: any) => s && typeof s === 'object')
      .map((s: any, i: number) => {
        const ok = s.outcome === 'passed';
        const actual = s.actual
          ? endDot(clean(s.actual))
          : ok
            ? 'Done as expected.'
            : endDot(clean(s.error || 'The step failed without a reason being recorded'));
        return {
          step: Number(s.step) || i + 1,
          text: s.text || s.description || (s.action ? String(s.action).replace(/_/g, ' ') : undefined),
          expected: s.expected,
          actual: !ok && s.actual && s.error ? `${endDot(clean(s.actual))} ${endDot(clean(s.error))}` : actual,
          status: ok ? 'passed' : 'failed',
          duration_ms: Number.isFinite(Number(s.duration_ms)) ? Number(s.duration_ms) : undefined,
        } as Recorded;
      });
  }
  if (Array.isArray(log.exchanges)) {
    return log.exchanges
      .filter((x: any) => x && typeof x === 'object')
      .map((x: any, i: number) => {
        const ok = x.outcome === 'passed' || (x.outcome === undefined && !x.failure);
        const res = x.response || {};
        const said = res.status !== undefined
          ? `The server answered ${res.status}${res.latency_ms !== undefined ? ` in ${res.latency_ms} ms` : ''}.`
          : x.error ? `No answer: ${clean(x.error)}.` : '';
        const actual = ok ? said || 'Done as expected.' : `${said ? said + ' ' : ''}${endDot(clean(x.failure || x.error || 'The check failed'))}`;
        return {
          step: Number(x.step) || i + 1,
          text: x.description,
          actual,
          status: ok ? 'passed' : 'failed',
          duration_ms: Number.isFinite(Number(res.latency_ms)) ? Number(res.latency_ms) : undefined,
        } as Recorded;
      });
  }
  return [];
}

const REMARK_STEP = /^Step (\d+) — (.*?): (done|FAILED — (.*)) \((\d+) ms\)\.?$/;

/** Steps from the runner's plain-language remarks ("Step 2 — …: done (54 ms)."). */
function remarkSteps(remarks: unknown): Recorded[] {
  if (!Array.isArray(remarks)) return [];
  const out: Recorded[] = [];
  for (const line of remarks) {
    const m = REMARK_STEP.exec(String(line || '').trim());
    if (!m) continue;
    const ok = m[3] === 'done';
    out.push({
      step: Number(m[1]),
      text: m[2],
      actual: ok ? 'Done as expected.' : endDot(clean(m[4] || 'The step failed')),
      status: ok ? 'passed' : 'failed',
      duration_ms: Number(m[5]),
    });
  }
  return out;
}

export function buildStepView(input: StepViewInput): StepView {
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  const stepLog = stepLogOf(evidence);
  const defs = definitionSteps(input);
  let source: StepView['source'] = 'definition';
  let recorded = recordedSteps(input.log);
  if (recorded.length) source = 'recorded';
  else {
    recorded = remarkSteps(input.result.remarks);
    if (recorded.length) source = 'remarks';
  }

  const status = String(input.result.status || '').toLowerCase();
  const casePassed = PASSED.has(status);
  const message = clean(input.result.message || '');
  const byNumber = new Map(recorded.map((r) => [r.step, r]));
  const count = Math.max(defs.length, recorded.length ? Math.max(...recorded.map((r) => r.step)) : 0);
  const anyFailed = recorded.some((r) => r.status === 'failed');

  const steps: RunStep[] = [];
  for (let n = 1; n <= count; n++) {
    const def = defs[n - 1];
    const rec = byNumber.get(n);
    const text = endDot(clean(def?.text || rec?.text || `Step ${n}`));
    const expected = endDot(clean(def?.expected || rec?.expected || 'The step completes without error.'));
    let actual: string;
    let st: StepStatus;
    if (rec) {
      actual = rec.actual || (rec.status === 'passed' ? 'Done as expected.' : 'The step failed.');
      st = rec.status;
    } else if (source !== 'definition') {
      // The runner logged steps but not this one: it stopped before reaching it.
      if (anyFailed || !casePassed) {
        actual = 'Not run — the test stopped at an earlier step.';
        st = 'not_run';
      } else {
        actual = 'Not recorded for this step.';
        st = 'not_recorded';
      }
    } else if (casePassed) {
      actual = count === 1 ? endDot(message || 'Done as expected') : 'Done — the whole test passed.';
      st = 'passed';
    } else if (count === 1 && status && status !== 'skipped') {
      actual = endDot(message || 'The test failed without a reason being recorded');
      st = 'failed';
    } else if (status === 'skipped') {
      actual = endDot(message || 'Skipped — the step was not run');
      st = 'not_run';
    } else {
      actual = 'Not recorded step by step — see the result of the case above.';
      st = 'not_recorded';
    }
    const step: RunStep = { step: n, text, expected, actual, status: st, evidence: [] };
    if (def?.testData) step.test_data = clean(def.testData);
    if (rec?.duration_ms !== undefined) step.duration_ms = rec.duration_ms;
    steps.push(step);
  }

  // Evidence goes on the step it was captured at; the rest belongs to the case.
  const caseLevel: RunEvidence[] = [];
  const failedStep = steps.find((s) => s.status === 'failed');
  const lastRun = [...steps].reverse().find((s) => s.status === 'passed' || s.status === 'failed');
  for (const ev of evidence) {
    if (ev === stepLog) { caseLevel.push(ev); continue; }
    const meta = (ev.metadata || {}) as Record<string, any>;
    const isShot = ev.evidence_type === 'screenshot' || String(ev.content_type || '').startsWith('image/');
    let target: RunStep | undefined;
    const n = Number(meta.step);
    if (Number.isInteger(n) && n > 0) target = steps[n - 1];
    else if (isShot && meta.source !== 'sit' && steps.length && source !== 'definition') {
      // The runner's final screenshot: the page as it was when the test ended.
      const outcome = String(meta.outcome || '');
      target = outcome === 'fail' ? failedStep || lastRun : outcome === 'pass' ? lastRun : undefined;
    } else if (isShot && steps.length === 1) target = steps[0];
    if (target) target.evidence.push(ev);
    else caseLevel.push(ev);
  }

  return { source, steps, evidence: caseLevel, step_log: stepLog };
}
