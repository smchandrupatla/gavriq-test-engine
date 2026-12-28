import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_LEASE_SECONDS, LOST_REASON, MAX_ATTEMPTS, attemptsOf, decideReclaim, leaseSeconds, reclaimStaleExecutions,
  type ReaperDb,
} from "../apps/api/src/execution-reaper.ts";

// KAN-2458: on Render's free plan the service sleeps after ~15 minutes without a request and the embedded worker dies with it.
// An execution it was running stayed 'running' for ever. The reaper puts such an execution back in the queue, and fails it
// after three losses.

type Row = {
  id: string; key: string; status: string; worker_id: string | null; created_at: number;
  started_at: number | null; finished_at: number | null; metadata: Record<string, unknown>;
};

/** An in-memory stand-in for the two tables the reaper touches. It answers the reaper's four statements by their shape. */
function fakePool(now = 1_000_000_000) {
  const executions: Row[] = [];
  const results: { execution_id: string; created_at: number }[] = [];
  const audit: any[] = [];
  const statements: string[] = [];
  const alive = new Set<string>(); // workers that sent a heartbeat in the last minute
  const db: ReaperDb = {
    async query(text, params = []) {
      statements.push(text.replace(/\s+/g, " ").trim());
      if (/^\s*SELECT e\.id/.test(text)) {
        const scoped = /e\.worker_id = \$1/.test(text);
        const rows = executions
          .filter((e) => (e.status === "running" || e.status === "preparing") && (!scoped || e.worker_id === params[0]))
          .map((e) => {
            const last = Math.max(e.started_at ?? e.created_at, ...results.filter((r) => r.execution_id === e.id).map((r) => r.created_at), 0);
            return { id: e.id, key: e.key, status: e.status, worker_id: e.worker_id, started_marker: e.started_at === null ? null : String(e.started_at),
                     metadata: e.metadata, idle_seconds: (now - last) / 1000, worker_alive: alive.has(e.worker_id ?? "") };
          });
        return { rows };
      }
      if (/^\s*(WITH requeued AS \(\s*)?UPDATE executions/.test(text)) {
        const [id, status, marker, attempts, note] = params as [string, string, string | null, number, string];
        const e = executions.find((x) => x.id === id);
        const sameStart = e && (marker === null ? e.started_at === null : String(e.started_at) === marker);
        if (!e || e.status !== status || !sameStart) return { rows: [] };
        if (/SET status = 'queued'/.test(text)) {
          const { identity_lane, serial_group, ...rest } = e.metadata as any;
          Object.assign(e, { status: "queued", worker_id: null, started_at: null, finished_at: null,
            metadata: { ...rest, attempts, last_reclaimed_at: now, last_reclaim_reason: note } });
          if (/DELETE FROM execution_results/.test(text)) for (let i = results.length - 1; i >= 0; i--) if (results[i]!.execution_id === id) results.splice(i, 1);
        } else {
          Object.assign(e, { status: "failed", finished_at: now, metadata: { ...e.metadata, attempts, abandoned: true, abandoned_reason: note } });
        }
        return { rows: [{ id }] };
      }
      if (/^\s*INSERT INTO audit_events/.test(text)) {
        audit.push({ action: params[0], resource_id: params[1], details: JSON.parse(String(params[2])) });
        return { rows: [] };
      }
      throw new Error(`unexpected statement: ${text}`);
    },
  };
  const add = (id: string, status: string, over: Partial<Row> = {}) => {
    const row: Row = { id, key: `EX-${id}`, status, worker_id: "render-embedded", created_at: now - 3_600_000,
      started_at: now - 1_800_000, finished_at: null, metadata: {}, ...over };
    executions.push(row);
    return row;
  };
  return { db, executions, results, audit, statements, add, now, alive };
}

const quiet = { log: () => {} };

test("the lease defaults to 600 seconds and EXECUTION_LEASE_SECONDS overrides it; nonsense falls back", () => {
  assert.equal(DEFAULT_LEASE_SECONDS, 600);
  assert.equal(leaseSeconds({}), 600);
  assert.equal(leaseSeconds({ EXECUTION_LEASE_SECONDS: "120" }), 120);
  for (const bad of ["0", "-5", "abc", ""]) assert.equal(leaseSeconds({ EXECUTION_LEASE_SECONDS: bad }), 600, `"${bad}"`);
});

test("a running execution with no sign of life for longer than the lease goes back to the queue with attempts = 1", async () => {
  const f = fakePool();
  const stale = f.add("a", "running", { metadata: { identity_lane: 1, serial_group: "sit", run_group: "g1" } });
  const out = await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(out.map((o) => [o.key, o.action, o.attempts]), [["EX-a", "requeued", 1]]);
  assert.equal(stale.status, "queued");
  assert.equal(stale.worker_id, null);
  assert.equal(stale.started_at, null);
  assert.equal(stale.metadata.attempts, 1);
  assert.equal(stale.metadata.run_group, "g1", "the run it belongs to is kept");
  assert.equal("identity_lane" in stale.metadata, false, "the lane of the lost attempt is released");
  assert.equal("serial_group" in stale.metadata, false);
});

test("a preparing execution is reclaimed the same way", async () => {
  const f = fakePool();
  const e = f.add("p", "preparing");
  await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.equal(e.status, "queued");
});

test("a fresh running execution is left alone, whether it just started or just recorded a result", async () => {
  const f = fakePool();
  const justStarted = f.add("fresh", "running", { started_at: f.now - 60_000 });
  const longButActive = f.add("active", "running", { started_at: f.now - 3_600_000 });
  f.results.push({ execution_id: "active", created_at: f.now - 30_000 });
  const out = await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(out, []);
  assert.equal(justStarted.status, "running");
  assert.equal(longButActive.status, "running");
  assert.equal(longButActive.metadata.attempts, undefined);
});

test("the lease boundary: exactly the lease is still alive, one second more is stale", async () => {
  const f = fakePool();
  const edge = f.add("edge", "running", { started_at: f.now - 600_000 });
  const over = f.add("over", "running", { started_at: f.now - 601_000 });
  await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.equal(edge.status, "running");
  assert.equal(over.status, "queued");
});

test("the third loss marks the execution failed with a plain reason, never queued again", async () => {
  const f = fakePool();
  const e = f.add("c", "running", { metadata: { attempts: 2 } });
  const out = await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(out.map((o) => [o.action, o.attempts]), [["failed", 3]]);
  assert.equal(e.status, "failed");
  assert.equal(e.finished_at, f.now);
  assert.equal(e.metadata.abandoned, true);
  assert.equal(e.metadata.abandoned_reason, "worker lost: service restarted or hibernated, 3 attempts");
  assert.equal(LOST_REASON, e.metadata.abandoned_reason);
  assert.equal(MAX_ATTEMPTS, 3);
});

test("one execution lost over and over walks queued, queued, failed", async () => {
  const f = fakePool();
  const e = f.add("loop", "running");
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) {
    await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
    seen.push(`${e.status}:${e.metadata.attempts}`);
    if (e.status === "queued") Object.assign(e, { status: "running", worker_id: "render-embedded", started_at: f.now - 1_800_000 }); // claimed again, lost again
  }
  assert.deepEqual(seen, ["queued:1", "queued:2", "failed:3"]);
});

test("executions that are queued, passed, failed, cancelled, error or timed out are never touched", async () => {
  const f = fakePool();
  const rows = ["queued", "passed", "failed", "cancelled", "error", "timed_out", "skipped", "blocked"].map((s) =>
    f.add(`s-${s}`, s, { started_at: s === "queued" ? null : f.now - 9_999_000, finished_at: s === "queued" ? null : f.now - 9_000_000 }));
  const before = JSON.stringify(rows);
  const out = await reclaimStaleExecutions(f.db, { leaseSeconds: 1, ...quiet });
  assert.deepEqual(out, []);
  assert.equal(JSON.stringify(rows), before);
  assert.ok(f.statements.every((s) => !/UPDATE|DELETE/.test(s)), "no write was issued");
});

test("the queue order is kept: a reclaimed execution keeps its created_at, so it is claimed before later arrivals", async () => {
  const f = fakePool();
  const first = f.add("first", "running", { created_at: f.now - 5_000_000 });
  const later = f.add("later", "queued", { created_at: f.now - 4_000_000, started_at: null });
  const newest = f.add("newest", "queued", { created_at: f.now - 1_000_000, started_at: null });
  await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  const claimOrder = f.executions.filter((e) => e.status === "queued").sort((a, b) => a.created_at - b.created_at).map((e) => e.id);
  assert.deepEqual(claimOrder, ["first", "later", "newest"]);
  assert.equal(first.created_at, f.now - 5_000_000);
  assert.equal(later.status, "queued");
  assert.equal(newest.status, "queued");
});

test("results the lost attempt recorded are discarded when the execution is requeued, and kept when it is failed", async () => {
  const f = fakePool();
  f.add("re", "running", { started_at: f.now - 3_000_000 });
  f.results.push({ execution_id: "re", created_at: f.now - 2_000_000 }, { execution_id: "other", created_at: 1 });
  await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(f.results.map((r) => r.execution_id), ["other"]);

  const g = fakePool();
  g.add("done", "running", { started_at: g.now - 3_000_000, metadata: { attempts: 2 } });
  g.results.push({ execution_id: "done", created_at: g.now - 2_000_000 });
  await reclaimStaleExecutions(g.db, { leaseSeconds: 600, ...quiet });
  assert.equal(g.results.length, 1, "what a failed execution did record stays as evidence");
});

test("every reclaim is logged with the reason and written to the audit log", async () => {
  const f = fakePool();
  f.add("x", "running", { worker_id: "render-embedded" });
  f.add("y", "running", { worker_id: "render-embedded", metadata: { attempts: 2 } });
  const lines: string[] = [];
  await reclaimStaleExecutions(f.db, { leaseSeconds: 600, log: (l) => lines.push(l) });
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /requeued execution EX-x: worker render-embedded lost \(attempt 1 of 3\)/);
  assert.match(lines[1]!, /failed execution EX-y/);
  assert.deepEqual(f.audit.map((a) => [a.action, a.resource_id]), [["execution.requeued", "x"], ["execution.failed", "y"]]);
  assert.equal(f.audit[0].details.attempts, 1);
  assert.equal(f.audit[0].details.lease_seconds, 600);
});

// Audit finding 3: a case longer than the lease was requeued (and its results deleted) while its worker was still running it.
test("a long case whose worker sent a heartbeat in the last minute is never reclaimed on the lease", async () => {
  const f = fakePool();
  const long = f.add("long", "running", { worker_id: "w-alive", started_at: f.now - 3_600_000 });
  f.results.push({ execution_id: "long", created_at: f.now - 3_000_000 });
  f.alive.add("w-alive");
  const silent = f.add("silent", "running", { worker_id: "w-silent", started_at: f.now - 3_600_000 });
  const out = await reclaimStaleExecutions(f.db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(out.map((o) => o.key), ["EX-silent"]);
  assert.equal(long.status, "running");
  assert.equal(f.results.length, 1, "the live case keeps its results");
  assert.equal(silent.status, "queued");
  // A worker that has just registered is alive too, yet what its previous process held is lost.
  await reclaimStaleExecutions(f.db, { restartedWorkerId: "w-alive", ...quiet });
  assert.equal(long.status, "queued");
  assert.equal(f.results.length, 0, "the requeue deletes the lost attempt's results in the same statement");
  assert.ok(f.statements.every((s) => !/^DELETE/.test(s)), "no separate delete");
});

test("an execution claimed again between the read and the write is not clobbered", async () => {
  const f = fakePool();
  const e = f.add("race", "running");
  const realQuery = f.db.query.bind(f.db);
  let raced = false;
  const db: ReaperDb = { async query(text, params) {
    const result = await realQuery(text, params);
    if (!raced && /^\s*SELECT e\.id/.test(text)) { raced = true; e.started_at = f.now - 1_000; } // another worker re-claimed it just now
    return result;
  } };
  const out = await reclaimStaleExecutions(db, { leaseSeconds: 600, ...quiet });
  assert.deepEqual(out, []);
  assert.equal(e.status, "running");
});

test("a worker that has just registered gets its own executions back at once, lease or no lease; other workers' are left", async () => {
  const f = fakePool();
  const mine = f.add("mine", "running", { started_at: f.now - 5_000, worker_id: "render-embedded" });
  const theirs = f.add("theirs", "running", { started_at: f.now - 5_000, worker_id: "worker-b" });
  const out = await reclaimStaleExecutions(f.db, { restartedWorkerId: "render-embedded", ...quiet });
  assert.deepEqual(out.map((o) => o.key), ["EX-mine"]);
  assert.equal(mine.status, "queued");
  assert.equal(theirs.status, "running");
  assert.equal(f.audit[0].details.restart, true);
});

test("a crash loop is bounded: restarts count as attempts too", async () => {
  const f = fakePool();
  const e = f.add("poison", "running", { metadata: { attempts: 2 } });
  await reclaimStaleExecutions(f.db, { restartedWorkerId: "render-embedded", ...quiet });
  assert.equal(e.status, "failed");
});

test("decideReclaim and attemptsOf read the counter defensively", () => {
  assert.equal(attemptsOf(null), 0);
  assert.equal(attemptsOf({ attempts: "2" }), 2);
  assert.equal(attemptsOf({ attempts: "x" }), 0);
  const row = { id: "i", key: "k", status: "running", worker_id: null, started_marker: null, metadata: null, idle_seconds: 700 };
  assert.deepEqual(decideReclaim(row, 600), { action: "requeue", attempts: 1 });
  assert.deepEqual(decideReclaim({ ...row, idle_seconds: 10 }, 600), { action: "keep" });
  assert.deepEqual(decideReclaim({ ...row, status: "cancelled" }, 600), { action: "keep" });
});

test("the reaper runs at API boot, every 15 seconds with the claim's housekeeping, and when a worker registers", () => {
  const server = readFileSync("apps/api/src/server.ts", "utf8");
  assert.match(server, /await reclaimQuietly\(\{ query \}\);[\s\S]*registerTargets/);
  assert.match(server, /setInterval\(\(\) => \{ void claimHousekeeping\(\); \}, CLAIM_HOUSEKEEPING_MS\)/);
  const claim = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(claim, /export const CLAIM_HOUSEKEEPING_MS = 15_000;/);
  assert.match(claim, /export async function claimHousekeeping\(\): Promise<void> \{\s+\/\/[^\n]*\n[^\n]*\n\s+await reclaimQuietly\(\{ query \}\);/);
  // Audit finding 12: not on every poll of every worker.
  const route = claim.slice(claim.indexOf("'/api/v1/executions/claim'"), claim.indexOf("const row = await withTransaction"));
  assert.doesNotMatch(route, /await reclaimQuietly|PREEMPT_FILLER_SQL|no worker free to take it|UPDATE case_owners/);
  assert.match(readFileSync("apps/api/src/routes/workers.ts", "utf8"), /reclaimQuietly\(\{ query \}, \{ restartedWorkerId: String\(b\.id\) \}\)/);
});

// KAN-2458 regression: a merge dropped the import of reclaimQuietly from routes/executions.ts, so every
// POST /api/v1/executions/claim answered 500 "reclaimQuietly is not defined" and no suite could run.
// Every route file that calls the reaper must import it.
test("every file that calls reclaimQuietly imports it from the reaper", () => {
  for (const file of ["apps/api/src/routes/executions.ts", "apps/api/src/routes/workers.ts", "apps/api/src/server.ts"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /\breclaimQuietly\s*\(/, `${file} should call reclaimQuietly`);
    assert.match(source, /import\s*\{[^}]*\breclaimQuietly\b[^}]*\}\s*from\s*['"][^'"]*execution-reaper\.js['"]/, `${file} calls reclaimQuietly but does not import it`);
  }
});

// Same merge dropped the suspension imports (RUNNABLE_SQL, partitionRunnable, ...) from routes/executions.ts.
test("routes/executions.ts imports every suspension helper it uses", () => {
  const source = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  for (const name of ["RUNNABLE_SQL", "leftOutMessage", "partitionRunnable", "skipSuspendedAtClaim", "suspendedRemark"]) {
    assert.match(source, new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*['"][^'"]*suspension\\.js['"]`), `${name} is used but not imported`);
  }
});
