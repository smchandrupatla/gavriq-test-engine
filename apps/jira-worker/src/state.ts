import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The Jira worker's saved progress: one record per issue it has picked, in a JSON file next to the worker's logs.
 *
 * After a crash or restart the worker reads this file and carries on from the saved stage, reusing the worktrees and the
 * pull requests already opened, so it never starts an issue twice or opens a second PR. The file holds facts the worker
 * observed (branch names, PR numbers, test results) and its own bookkeeping. Of Jira's text it holds only what the stages
 * need again: the issue's type, priority, summary and labels, and what the review run returned (its plan, its question,
 * the parts it added). It never holds the description or a comment.
 */

export type Stage =
  | 'picked'
  | 'reviewed'
  | 'planned'
  | 'claimed'
  | 'implementing'
  | 'pr-open'
  | 'merged'
  | 'deployed'
  | 'proved'
  | 'closed'
  | 'parked';

export type RepoName = 'sand-bench' | 'engine';

export interface PrRecord {
  repo: RepoName;
  number: number;
  url: string;
  merged: boolean;
  mergeCommit?: string;
}

export interface TestRecord {
  name: string;
  kind: 'unit' | 'sit' | 'catalogue';
  path: string;
  status?: 'passed' | 'failed' | 'skipped' | 'inconclusive' | 'deferred';
  how?: string;
}

export interface IssueRecord {
  key: string;
  type: string;
  stage: Stage;
  /** Failed attempts before the merge (review, claim, implement, the checks before the PR): three park the issue. */
  attempts: number;
  /** Failed attempts of the proof (merged onward: rebuild, roll-in, reruns, the closing check), counted on their own: three park the issue. */
  proofAttempts?: number;
  /** The stage the issue was at when it was parked: where `--retry` puts it back. */
  parkedFrom?: Stage;
  branch?: string;
  worktrees: Partial<Record<RepoName, string>>;
  prs: PrRecord[];
  tests: TestRecord[];
  fixedCases: string[];
  parkedReason?: string;
  updatedAt: string;
  /** What the review stage found out about the issue (reproduced, already fixed, size, and so on). */
  review?: Record<string, unknown>;
  changedFiles?: string[];
  catalogueFiles?: string[];
  newCaseKeys?: string[];
  linkedCases?: string[];
  followUpPrs?: PrRecord[];
}

/**
 * Trouble that is the machine's and not an issue's (the engine or the local Sand Bench down, a rebuild refused, Claude not
 * answering): no attempt is counted for it. The cycle waits instead, and stops the worker when it goes on.
 */
export interface EnvironmentState {
  /** Proof-environment faults in a row; the first proof step that works again sets it back to 0. */
  faults: number;
  /** The cycle does nothing before this time (ISO). */
  backoffUntil?: string;
  /** Why the last fault was counted, or why the worker is waiting. */
  reason?: string;
  /** Set when the worker stopped itself: when and why. Cleared by the first proof step that works again. */
  halted?: { at: string; reason: string };
}

export interface WorkerState {
  version: 1;
  issues: Record<string, IssueRecord>;
  /** Issues the worker looked at and left alone, with the reason, so it does not pick them again. */
  skipped: Record<string, string>;
  env?: EnvironmentState;
}

/** Stages in which an issue needs nothing from the main loop right now. */
const NOT_IN_FLIGHT: ReadonlySet<Stage> = new Set<Stage>(['closed', 'parked', 'planned', 'merged', 'deployed', 'proved']);
/** Stages in which an issue is merged and is waiting for (or going through) its proof window. */
const WAITING_FOR_PROOF: ReadonlySet<Stage> = new Set<Stage>(['merged', 'deployed', 'proved']);

/** Reads the saved progress. A missing file is an empty state; a damaged one is an error so progress is never silently lost. */
export function loadState(file: string): WorkerState {
  if (!existsSync(file)) return { version: 1, issues: {}, skipped: {} };
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<WorkerState> | null;
  if (!parsed || parsed.version !== 1) throw new Error(`${file}: unsupported state version ${String(parsed?.version)}`);
  const env = parsed.env && typeof parsed.env === 'object' && Number.isFinite(parsed.env.faults) ? { env: parsed.env } : {};
  return { version: 1, issues: parsed.issues ?? {}, skipped: parsed.skipped ?? {}, ...env };
}

/** Saves by writing a temp file and renaming it over the real one, so a crash mid-save cannot leave half a file. */
export function saveState(file: string, s: WorkerState): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, file);
}

/** Records a newly picked issue. One that is already recorded is returned as it is, so a restart keeps its progress. */
export function startIssue(s: WorkerState, key: string, type: string): IssueRecord {
  const existing = s.issues[key];
  if (existing) return existing;
  const rec: IssueRecord = {
    key,
    type,
    stage: 'picked',
    attempts: 0,
    worktrees: {},
    prs: [],
    tests: [],
    fixedCases: [],
    updatedAt: new Date().toISOString(),
  };
  s.issues[key] = rec;
  return rec;
}

/**
 * Moves an issue to a stage and merges in the patch. Fields the patch does not name (or names as undefined) keep their
 * saved value; the key and the given stage cannot be changed through the patch.
 */
export function advance(s: WorkerState, key: string, stage: Stage, patch: Partial<IssueRecord> = {}): IssueRecord {
  const rec = s.issues[key];
  if (!rec) throw new Error(`${key}: no saved progress to advance (startIssue was not called)`);
  const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const next: IssueRecord = { ...rec, ...given, key, stage, updatedAt: new Date().toISOString() };
  s.issues[key] = next;
  return next;
}

/** The issue the main loop should work on: the first one that is not closed, parked, planned or waiting for proof. */
export function current(s: WorkerState): IssueRecord | undefined {
  return Object.values(s.issues).find((r) => !NOT_IN_FLIGHT.has(r.stage));
}

/** Issues that are merged and waiting for the proof window, being deployed, or deployed and being proved. */
export function awaitingProof(s: WorkerState): IssueRecord[] {
  return Object.values(s.issues).filter((r) => WAITING_FOR_PROOF.has(r.stage));
}

/** Remembers that an issue was looked at and left alone, and why. */
export function skip(s: WorkerState, key: string, reason: string): void {
  s.skipped[key] = reason;
}
