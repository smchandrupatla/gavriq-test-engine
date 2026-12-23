import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The Jira worker's saved progress: one record per issue it has picked, in a JSON file next to the worker's logs.
 *
 * After a crash or restart the worker reads this file and carries on from the saved stage, reusing the worktrees and the
 * pull requests already opened, so it never starts an issue twice or opens a second PR. The file holds facts the worker
 * observed (branch names, PR numbers, test results), never text taken from Jira.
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
  attempts: number;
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

export interface WorkerState {
  version: 1;
  issues: Record<string, IssueRecord>;
  /** Issues the worker looked at and left alone, with the reason, so it does not pick them again. */
  skipped: Record<string, string>;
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
  return { version: 1, issues: parsed.issues ?? {}, skipped: parsed.skipped ?? {} };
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
