/**
 * What each worker is doing right now, in one word and one line, for the Workers View.
 *
 * Owner decision, 2026-12-24: the Workers View counts the workers by the job they are doing (running cases, GPW role
 * work, QA/QC review, fixing a case, test review, idle) and shows a busy worker's job in red, so it is plain how many
 * workers are on each kind of work and which ones sit idle.
 *
 * Engine workers (the containers that claim runs, GPW reviews and GPW role assignments) and fix agents (the host
 * programs that take fix proposals and quality reviews) are both counted; a fix agent only shows while it holds a
 * proposal, since it has no registration of its own.
 */

import { PASSES_TO_PROVE } from './case-ownership.js';

export type JobKind = 'running' | 'gpw_role' | 'qa_review' | 'fixing' | 'code_work' | 'test_review' | 'idle' | 'offline';

/** The order the counts are shown in, with the plain name of each job. */
export const JOB_KINDS: Array<{ kind: JobKind; label: string }> = [
  { kind: 'running', label: 'Running cases' },
  { kind: 'fixing', label: 'Fixing a case' },
  { kind: 'code_work', label: 'Fixing application code' },
  { kind: 'test_review', label: 'Test review' },
  { kind: 'qa_review', label: 'QA/QC review' },
  { kind: 'gpw_role', label: 'GPW role work' },
  { kind: 'idle', label: 'Idle' },
  { kind: 'offline', label: 'Offline' },
];

export interface Job { kind: JobKind; label: string }

export interface WorkerRow {
  status?: string | null;
  reviewing?: number | null;
  assignment?: { role?: string | null; objective?: string | null } | null;
  /** The case this worker owns (case-ownership.ts): it fixes and proves it, and takes no other case meanwhile. */
  owning?: { case_key: string; state: string; passes_in_row?: number | null } | null;
}

export interface ExecutionRow {
  run_id?: string | null;
  key?: string | null;
  current_case_key?: string | null;
  current_case_name?: string | null;
}

export interface FixClaim { case_key?: string | null; source?: string | null }

/** Sources of a fix proposal that review a case rather than fix a failing one. */
const REVIEW_SOURCES = ['quality_review', 'periodic_review'];

function short(text: string, max = 90): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

/** One engine worker's job: offline, then the case it owns (fixing or proving it), then running cases, then GPW role work, then QA/QC review, else idle. */
export function workerJob(w: WorkerRow, executions: ExecutionRow[] = []): Job {
  if (w.status === 'offline') return { kind: 'offline', label: 'Offline' };
  if (w.owning?.case_key) {
    const label = w.owning.state === 'proving'
      ? `Proving ${w.owning.case_key} (${Number(w.owning.passes_in_row || 0)} of ${PASSES_TO_PROVE} passes)`
      : `Fixing ${w.owning.case_key}`;
    return { kind: 'fixing', label: short(label) };
  }
  const e = executions[0];
  if (e) {
    const what = e.current_case_name || e.current_case_key || 'starting its next case';
    const run = e.run_id || e.key;
    const more = executions.length > 1 ? ` (+${executions.length - 1} more)` : '';
    return { kind: 'running', label: short(`Running ${what}${run ? ` · ${run}` : ''}`) + more };
  }
  if (w.status === 'busy') return { kind: 'running', label: 'Running cases for another application or environment' };
  if (w.assignment?.role) {
    return { kind: 'gpw_role', label: short(`GPW ${w.assignment.role}: ${w.assignment.objective || 'role assignment'}`) };
  }
  if (Number(w.reviewing || 0) > 0) {
    const n = Number(w.reviewing);
    return { kind: 'qa_review', label: `QA/QC review of ${n} result${n === 1 ? '' : 's'}` };
  }
  return { kind: 'idle', label: 'Idle' };
}

/** A fix agent's job from the proposal it holds. */
export function fixerJob(p: FixClaim): Job {
  const key = p.case_key || 'a case';
  return REVIEW_SOURCES.includes(String(p.source || ''))
    ? { kind: 'test_review', label: short(`Reviewing ${key}`) }
    : { kind: 'fixing', label: short(`Fixing ${key}`) };
}

/** A builder's job from the work item it holds (work-items.ts). */
export function builderJob(w: { key: string; kind: string; title: string }): Job {
  return { kind: 'code_work', label: short(`${w.kind === 'jira_task' ? 'Jira task' : 'Code fix'} ${w.key} · ${w.title}`) };
}

/** How many of the given jobs are of each kind; every kind is present, zero included. */
export function jobCounts(jobs: Job[]): Record<JobKind, number> {
  const counts = Object.fromEntries(JOB_KINDS.map((k) => [k.kind, 0])) as Record<JobKind, number>;
  for (const j of jobs) counts[j.kind]++;
  return counts;
}
