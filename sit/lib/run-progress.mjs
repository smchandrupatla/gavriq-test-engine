import { randomBytes } from "node:crypto";

// KAN-2721: progress of one Test Engine run, so a caller (the Harness pipeline) that is handed a run ID can ask how far the run
// has got, when it should finish, and what its final status was. Pure functions over a plain object: no clock, no I/O, so the
// arithmetic is tested with a fake clock (tests/sit-run-progress.test.ts). The console keeps one of these per run.

/** A run ID that is readable, unique enough for a handful of runs per day and safe in a URL: sit-<time base36>-<8 hex>. */
export function newRunId(now = Date.now()) {
  return `sit-${now.toString(36)}-${randomBytes(4).toString("hex")}`;
}

/** Start tracking a run of `filesTotal` case files. `startedAt` is epoch ms. */
export function createRunProgress({ runId, filesTotal, startedAt, label }) {
  return {
    runId, label: label || "all cases", filesTotal, startedAt,
    status: "running", filesDone: 0, currentFile: null, currentFileStartedAt: null,
    doneMs: 0, passed: 0, failed: 0, skipped: 0, reported: 0,
    finishedAt: null, result: null, error: null,
  };
}

export function fileStarted(p, fileName, now) {
  p.currentFile = fileName;
  p.currentFileStartedAt = now;
}

/** `results` are the parsed cases of the file that just finished (each has `status` and `passed`). */
export function fileFinished(p, results, now) {
  for (const row of results) {
    p.reported += 1;
    if (row.status === "skipped" || row.status === "todo") p.skipped += 1;
    else if (row.status === "failed" || (!row.status && !row.passed)) p.failed += 1;
    else if (row.passed) p.passed += 1;
  }
  if (p.currentFileStartedAt !== null) p.doneMs += Math.max(0, now - p.currentFileStartedAt);
  p.filesDone += 1;
  p.currentFile = null;
  p.currentFileStartedAt = null;
}

/** `status` is the final status: "passed", "failed" or "crashed". `summary` is the run's total/passed/failed/skipped. */
export function finishRun(p, { status, summary = null, error = null }, now) {
  p.status = status;
  p.finishedAt = now;
  p.result = summary;
  p.error = error;
  p.currentFile = null;
  p.currentFileStartedAt = null;
}

/**
 * What a poller is told. The estimate is the average time of the files finished so far times the files still to come, less the
 * time already spent in the current file. Files differ a lot in length, so it is a rough guide, and absent until one file is done.
 */
export function snapshot(p, now) {
  const finished = p.status !== "running";
  const end = finished ? p.finishedAt : now;
  let estimatedRemainingMs = null;
  let estimatedFinishAt = null;
  if (!finished && p.filesDone > 0) {
    const average = p.doneMs / p.filesDone;
    const inCurrent = p.currentFileStartedAt === null ? 0 : Math.max(0, now - p.currentFileStartedAt);
    estimatedRemainingMs = Math.max(0, Math.round(average * (p.filesTotal - p.filesDone) - inCurrent));
    estimatedFinishAt = new Date(now + estimatedRemainingMs).toISOString();
  }
  return {
    runId: p.runId,
    status: p.status,
    label: p.label,
    startedAt: new Date(p.startedAt).toISOString(),
    finishedAt: finished ? new Date(p.finishedAt).toISOString() : null,
    elapsedMs: Math.max(0, end - p.startedAt),
    filesTotal: p.filesTotal,
    filesDone: p.filesDone,
    currentFile: p.currentFile,
    cases: { reported: p.reported, passed: p.passed, failed: p.failed, skipped: p.skipped },
    estimatedRemainingMs,
    estimatedFinishAt,
    result: p.result,
    ...(p.error ? { error: p.error } : {}),
  };
}
