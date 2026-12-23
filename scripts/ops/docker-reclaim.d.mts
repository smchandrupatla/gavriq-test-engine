// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Types for scripts/ops/docker-reclaim.mjs (fork of Sand Bench KAN-2766), so tests/docker-reclaim.test.ts typechecks against the
// routine's pure helpers. The behaviour and the reasons are documented in the .mjs file.
export class ReclaimArgError extends Error {}
export const DEFAULT_MIN_AGE: string;
export const BUSY_WINDOW_MS: number;
export const DAILY_LOCK_STALE_MS: number;
export const GATE_LOCK_STALE_MS: number;
export const MAX_LOG_LINES: number;
export const DEFAULT_KEEP_PROJECTS: string[];
export const COMPOSE_PROJECT_LABEL: string;
export type ReclaimOptions = { dryRun: boolean; force: boolean; checkBusy: boolean; minAge: string; keepProjects: string[] };
export type PruneStep = { what: string; args: string[] };
export type ProcessInfo = { commandLine: string | null | undefined; startedMs?: number; pid?: number };
export function otherReclaimRunning(processes: ProcessInfo[] | null | undefined, selfPid: number, parentPid: number): boolean;
export type DfRow = { type: string; count: number; active: number; bytes: number; reclaimableBytes: number };
export type StepResult = { what: string; command?: string; ok: boolean; bytes: number; error?: string };
export type ReclaimResult = {
  startedAt?: string; status: string; reason?: string; dryRun?: boolean; minAge?: string; keepProjects?: string[]; plan?: string[];
  steps?: StepResult[]; before?: DfRow[]; after?: DfRow[]; reclaimedBytes?: number; diskFileBytes?: number; notes?: string[];
};
export function parseKeepProjects(value: string | null | undefined): string[];
export function parseArgs(argv: string[], env?: Record<string, string | undefined>): ReclaimOptions;
export function prunePlan(minAge?: string, keepProjects?: string[], stoppedProjects?: string[]): PruneStep[];
export const STOPPED_LIST_ARGS: string[];
export const STOPPED_INSPECT_FORMAT: string;
export type StoppedContainer = { project: string; restart: string };
export function parseStopped(output: string | null | undefined): StoppedContainer[];
export function keptStackNotes(stopped: StoppedContainer[] | null | undefined, keepProjects: string[]): string[];
export const WORKER_TEMP_MIN_AGE_MINUTES: number;
export const WORKER_CONTAINER_FILTER: string;
export function workerTempCleanupArgs(minutes?: number): string[];
export const WORKER_LIVE_ARGS: string[];
export function isRemovableWorkerTempPath(p: unknown): boolean;
export function removableWorkerTempPaths(found: string | null | undefined, liveCommandLines: string | null | undefined): string[];
export function busyReason(commandLine: string | null | undefined): string | null;
export function findBusyCommand(processes: ProcessInfo[] | null | undefined, nowMs: number, windowMs?: number): string | null;
export function gateLockReason(input: { dailyLock: { pid?: number; at?: number } | null; gateLockMtimeMs: number | null; nowMs: number; pidAlive: (pid: number) => boolean }): string | null;
export const WORKER_DEPLOY_LOCK: string;
export const WORKER_DEPLOY_LOCK_STALE_MS: number;
export function workerDeployLockReason(lock: unknown, nowMs: number, pidAlive: (pid: number) => boolean): string | null;
export function readWorkerDeployLock(root: string): unknown;
export function toBytes(text: string | null | undefined): number;
export function formatBytes(bytes: number): string;
export function reclaimedBytes(output: string | null | undefined): number;
export function parseDf(output: string | null | undefined): DfRow[];
export function usedBytes(rows: DfRow[] | null | undefined): number;
export function summaryLine(result: ReclaimResult): string;
export function trimLog(text: string, maxLines?: number): string;
export function writesLastJson(result: { status?: string } | undefined | null): boolean;
