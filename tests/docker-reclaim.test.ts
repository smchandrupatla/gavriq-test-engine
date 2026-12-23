// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The Test Engine copy of the Docker space reclaim (scripts/ops/docker-reclaim.mjs), a fork of Sand Bench KAN-2766. No Docker is run
// here: only the routine's decisions are. They matter because the routine deletes things unattended, every 30
// minutes: it must never touch a volume (the databases), never prune under a build or a gate, and report truthfully.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BUSY_WINDOW_MS, COMPOSE_PROJECT_LABEL, DAILY_LOCK_STALE_MS, DEFAULT_KEEP_PROJECTS, DEFAULT_MIN_AGE, GATE_LOCK_STALE_MS, ReclaimArgError, STOPPED_INSPECT_FORMAT, STOPPED_LIST_ARGS,
  keptStackNotes, parseKeepProjects, parseStopped,
  busyReason, findBusyCommand, formatBytes, gateLockReason, otherReclaimRunning, parseArgs, parseDf, prunePlan, reclaimedBytes, summaryLine, toBytes, trimLog, usedBytes, writesLastJson, workerTempCleanupArgs, isRemovableWorkerTempPath, removableWorkerTempPaths,
  WORKER_DEPLOY_LOCK, WORKER_DEPLOY_LOCK_STALE_MS, readWorkerDeployLock, workerDeployLockReason,
} from "../scripts/ops/docker-reclaim.mjs";
import { pathsFor } from "../apps/jira-worker/src/wire.js";

const NOW = Date.parse("2026-12-14T08:00:00Z");
const repoFile = (...parts: string[]) => readFileSync(path.join(import.meta.dirname, "..", ...parts), "utf8");

test("the plan removes stopped containers, unused images, unused networks and the build cache, in that order", () => {
  const plan = prunePlan();
  assert.deepEqual(plan.map((s) => s.args.slice(0, 2).join(" ")), ["container prune", "image prune", "network prune", "builder prune", "buildx history"]);
  assert.ok(plan[1]?.args.includes("-a"), "all unused images, not only untagged ones");
  assert.ok(plan[3]?.args.includes("-a"), "the whole build cache");
  for (const step of plan.slice(0, 4)) assert.ok(step.args.includes("-f"), `${step.what} must not wait for a confirmation nobody can give`);
  assert.deepEqual(plan[4]?.args, ["buildx", "history", "rm", "--all"], "build history records go too");
});

test("the plan never touches a volume, with or without a grace period", () => {
  for (const minAge of [DEFAULT_MIN_AGE, "0", "2h"]) {
    for (const step of prunePlan(minAge)) {
      assert.ok(!step.args.some((a) => /volume/i.test(a)), `"docker ${step.args.join(" ")}" names a volume`);
      assert.notEqual(step.args[0], "system", "docker system prune can take --volumes; the plan uses the four narrow commands");
    }
  }
});

/** The values of a command's --filter options, in order. */
const filtersOf = (args: string[]) => args.filter((_, i) => args[i - 1] === "--filter");
/** The container commands of a plan: there is one, or several when other compose projects have stopped containers. */
const containerSteps = (plan: { what: string; args: string[] }[]) => plan.filter((s) => s.args[0] === "container");

test("the grace period is passed to every command as an until filter, and 0 removes it", () => {
  for (const step of prunePlan("10m", DEFAULT_KEEP_PROJECTS, ["scratch"]).filter((s) => s.args[0] !== "buildx")) {
    assert.deepEqual(filtersOf(step.args).filter((f) => f.startsWith("until=")), ["until=10m"], `docker ${step.args.join(" ")}`);
  }
  for (const step of prunePlan("10m", []).slice(0, 4)) assert.deepEqual(step.args.slice(-2), ["--filter", "until=10m"]);
  for (const step of prunePlan("0", DEFAULT_KEEP_PROJECTS, ["scratch"])) assert.ok(!step.args.some((a) => a.startsWith("until=")), `docker ${step.args.join(" ")}`);
  for (const step of prunePlan("0", [])) assert.ok(!step.args.includes("--filter"));
});

test("the stopped containers of the long-lived stacks are never removed: no command can match one", () => {
  assert.deepEqual(DEFAULT_KEEP_PROJECTS, ["gavriq-test-engine", "sand-bench-enterprise", "gavriq-ftp-desk", "gavriq-kafka-desk", "gavriq-mq-desk", "gavriq-api-desk", "gpw-stage", "gavriq-sfs-platform", "sbe-sfs-preprod"]);
  // Every protected stack is down, and two other projects have leftovers.
  const plan = prunePlan("10m", DEFAULT_KEEP_PROJECTS, [...DEFAULT_KEEP_PROJECTS, "", "scratch-b", "scratch-a", "scratch-a"]);
  assert.deepEqual(containerSteps(plan).map((s) => s.args), [
    ["container", "prune", "-f", "--filter", "until=10m", "--filter", `label!=${COMPOSE_PROJECT_LABEL}`],
    ["container", "prune", "-f", "--filter", "until=10m", "--filter", `label=${COMPOSE_PROJECT_LABEL}=scratch-a`],
    ["container", "prune", "-f", "--filter", "until=10m", "--filter", `label=${COMPOSE_PROJECT_LABEL}=scratch-b`],
  ]);
  assert.deepEqual(containerSteps(plan).map((s) => s.what), ["stopped containers", "stopped containers of scratch-a", "stopped containers of scratch-b"]);
  for (const step of plan) {
    for (const project of DEFAULT_KEEP_PROJECTS) assert.ok(!step.args.some((a) => a.includes(project)), `"docker ${step.args.join(" ")}" names ${project}`);
  }
  assert.deepEqual(plan.map((s) => s.args.slice(0, 2).join(" ")), ["container prune", "container prune", "container prune", "image prune", "network prune", "builder prune", "buildx history"], "containers still go first");
});

test("the container commands never rely on several label!= filters, which Docker reads as protecting nothing", () => {
  // Docker spares a container only when it carries ALL the label!= values of one prune, and no container belongs to two projects. So the
  // only label!= filter allowed is the label's name with no value: it spares every container that belongs to a compose project.
  for (const stopped of [[], ["scratch"], [...DEFAULT_KEEP_PROJECTS, "scratch", "other"]]) {
    for (const step of containerSteps(prunePlan("10m", DEFAULT_KEEP_PROJECTS, stopped))) {
      const labels = filtersOf(step.args).filter((f) => f.startsWith("label"));
      assert.equal(labels.length, 1, `one label filter in "docker ${step.args.join(" ")}"`);
      assert.ok(labels[0] === `label!=${COMPOSE_PROJECT_LABEL}` || /^label=com\.docker\.compose\.project=[a-z0-9][a-z0-9_-]*$/.test(labels[0]!), labels[0]);
    }
  }
  assert.equal(COMPOSE_PROJECT_LABEL, "com.docker.compose.project");
});

test("a project name Docker reports that compose would never use is not put into a command", () => {
  const plan = prunePlan("10m", DEFAULT_KEEP_PROJECTS, ["Weird Name", "x --volumes", "a=b", "-lead", "", null as never]);
  assert.equal(containerSteps(plan).length, 1, "only the command for containers outside every compose project");
});

test("DOCKER_RECLAIM_KEEP_PROJECTS replaces the list of protected projects", () => {
  assert.deepEqual(parseArgs([], {}).keepProjects, DEFAULT_KEEP_PROJECTS);
  assert.notEqual(parseArgs([], {}).keepProjects, DEFAULT_KEEP_PROJECTS, "a copy: a caller cannot change the default list");
  const keep = parseArgs([], { DOCKER_RECLAIM_KEEP_PROJECTS: "alpha, beta_2,alpha" }).keepProjects;
  assert.deepEqual(keep, ["alpha", "beta_2"]);
  const steps = containerSteps(prunePlan("10m", keep, ["alpha", "beta_2", "gavriq-test-engine"]));
  assert.deepEqual(steps.map((s) => filtersOf(s.args).at(-1)), [`label!=${COMPOSE_PROJECT_LABEL}`, `label=${COMPOSE_PROJECT_LABEL}=gavriq-test-engine`], "the default projects are no longer protected; the named ones are");
});

test("an empty DOCKER_RECLAIM_KEEP_PROJECTS protects none: the one plain prune of stopped containers", () => {
  for (const value of ["", "  "]) assert.deepEqual(parseArgs([], { DOCKER_RECLAIM_KEEP_PROJECTS: value }).keepProjects, []);
  assert.deepEqual(parseKeepProjects(undefined), DEFAULT_KEEP_PROJECTS, "not set is not the same as empty");
  const plan = prunePlan("10m", [], ["gavriq-test-engine", "scratch"]);
  assert.deepEqual(containerSteps(plan).map((s) => s.args), [["container", "prune", "-f", "--filter", "until=10m"]]);
  assert.equal(plan.length, 5);
});

test("a bad name in DOCKER_RECLAIM_KEEP_PROJECTS is refused before anything runs", () => {
  for (const value of ["Gavriq-Test-Engine", "a b", "a;b", "a,,b", "a,", ",", "-lead", "_lead", "a=b", "gavriq-test-engine --volumes", "x,label=y", "*"]) {
    assert.throws(() => parseArgs([], { DOCKER_RECLAIM_KEEP_PROJECTS: value }), ReclaimArgError, JSON.stringify(value));
  }
  assert.deepEqual(parseKeepProjects("a1,b-2,c_3"), ["a1", "b-2", "c_3"]);
});

test("the image, network and build cache commands are the same whatever is protected", () => {
  const rest = (plan: { args: string[] }[]) => plan.filter((s) => s.args[0] !== "container").map((s) => s.args);
  const expected = [
    ["image", "prune", "-a", "-f", "--filter", "until=10m"],
    ["network", "prune", "-f", "--filter", "until=10m"],
    ["builder", "prune", "-a", "-f", "--filter", "until=10m"],
    ["buildx", "history", "rm", "--all"],
  ];
  assert.deepEqual(rest(prunePlan()), expected);
  assert.deepEqual(rest(prunePlan("10m", [])), expected);
  assert.deepEqual(rest(prunePlan("10m", ["alpha"], ["alpha", "scratch"])), expected);
});

test("the stopped containers are listed with commands that only read, and odd lines are dropped", () => {
  assert.deepEqual(STOPPED_LIST_ARGS.slice(0, 3), ["ps", "-a", "-q"]);
  assert.deepEqual(filtersOf(STOPPED_LIST_ARGS), ["status=exited", "status=created", "status=dead"]);
  assert.equal(STOPPED_INSPECT_FORMAT, `{{index .Config.Labels "com.docker.compose.project"}}|{{.HostConfig.RestartPolicy.Name}}`);
  const rows = parseStopped("gavriq-test-engine|unless-stopped\r\n|no\nscratch|\nerror: no such object: 0123456789ab\nWeird Name|always\nsand-bench-enterprise|on-failure\n\n");
  assert.deepEqual(rows, [
    { project: "gavriq-test-engine", restart: "unless-stopped" },
    { project: "", restart: "no" },
    { project: "scratch", restart: "no" },
    { project: "sand-bench-enterprise", restart: "on-failure" },
  ]);
  assert.deepEqual(parseStopped(null), []);
});

test("a protected stack that is down is named in the notes, counting only containers that are meant to be running", () => {
  const stopped = [
    ...Array.from({ length: 43 }, (_, i) => ({ project: "gavriq-test-engine", restart: i % 2 ? "always" : "unless-stopped" })),
    { project: "gavriq-test-engine", restart: "no" },
    { project: "sand-bench-enterprise", restart: "unless-stopped" },
    { project: "gavriq-ftp-desk", restart: "no" },
    { project: "gavriq-mq-desk", restart: "on-failure" },
    { project: "scratch", restart: "always" },
    { project: "", restart: "always" },
  ];
  assert.deepEqual(keptStackNotes(stopped, DEFAULT_KEEP_PROJECTS), [
    "kept 43 stopped container(s) of gavriq-test-engine: start them with docker compose up -d",
    "kept 1 stopped container(s) of sand-bench-enterprise: start them with docker compose up -d",
  ]);
  assert.deepEqual(keptStackNotes(stopped, []), []);
  assert.deepEqual(keptStackNotes([], DEFAULT_KEEP_PROJECTS), []);
  assert.deepEqual(keptStackNotes(null, DEFAULT_KEEP_PROJECTS), []);
});

test("options: defaults, the environment setting, and the command line winning over it", () => {
  assert.deepEqual(parseArgs([], {}), { dryRun: false, force: false, checkBusy: false, minAge: DEFAULT_MIN_AGE, keepProjects: DEFAULT_KEEP_PROJECTS });
  assert.equal(parseArgs([], { DOCKER_RECLAIM_MIN_AGE: "45m" }).minAge, "45m");
  assert.deepEqual(parseArgs(["--dry-run", "--force", "--min-age=0"], { DOCKER_RECLAIM_MIN_AGE: "45m" }), { dryRun: true, force: true, checkBusy: false, minAge: "0", keepProjects: DEFAULT_KEEP_PROJECTS });
  assert.equal(parseArgs(["--check-busy"], {}).checkBusy, true);
});

test("a bad option or grace period is refused before anything runs", () => {
  for (const argv of [["--volumes"], ["--min-age=ten"], ["--min-age=10m --volumes"], ["--min-age="], ["--min-age=-5m"]]) {
    assert.throws(() => parseArgs(argv, {}), ReclaimArgError, argv.join(" "));
  }
  assert.throws(() => parseArgs([], { DOCKER_RECLAIM_MIN_AGE: "10m; docker volume prune" }), ReclaimArgError);
});

test("a build, a pull or a compose up counts as Docker being busy", () => {
  assert.equal(busyReason(`"C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" compose -f docker-compose.yml -f deploy/agent-engine/docker-compose.yml up -d --build api`), "docker up");
  assert.equal(busyReason("docker build -t sandbench-api ."), "docker build");
  assert.equal(busyReason(`"C:\\Users\\x\\.docker\\cli-plugins\\docker-buildx.exe" buildx bake --file -`), "docker bake");
  assert.equal(busyReason("docker-compose.exe compose --profile tools pull"), "docker pull");
  assert.equal(busyReason("docker image load -i images.tar"), "docker load");
});

test("commands that build nothing are not busy, even when the word build appears later", () => {
  for (const cmd of [
    "docker exec sand-bench-enterprise-api-1 npm run build",
    "docker compose logs -f api",
    "docker ps -a --filter name=up",
    "docker run --rm alpine pull",
    "docker image prune -a -f --filter until=10m",
    "docker builder prune -a -f",
    "docker system df",
    "docker compose down",
    "",
  ]) assert.equal(busyReason(cmd), null, cmd);
  assert.equal(busyReason(null), null);
});

test("a shell running a deploy script is busy; a program that only mentions one is not", () => {
  assert.equal(busyReason(`powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\\repo\\scripts\\deploy\\rebuild-and-deploy.ps1"`), "scripts/deploy/rebuild-and-deploy.ps1");
  assert.equal(busyReason(`"C:\\Program Files\\Git\\usr\\bin\\bash.exe" scripts/deploy/release-gate.sh`), "scripts/deploy/release-gate.sh");
  assert.equal(busyReason(`claude.exe -p "read scripts/deploy/release-gate.sh and explain it"`), null);
  assert.equal(busyReason("node scripts/ops/docker-reclaim.mjs"), null, "the routine does not see itself as a deploy");
});

test("a build counts only inside the window, so an attached compose up does not switch the routine off for the day", () => {
  const up = "docker compose up";
  assert.equal(findBusyCommand([{ commandLine: "docker ps", startedMs: NOW - 1000 }, { commandLine: up, startedMs: NOW - 5 * 60_000 }], NOW), "docker up");
  assert.equal(findBusyCommand([{ commandLine: up, startedMs: NOW - BUSY_WINDOW_MS - 1 }], NOW), null);
  assert.equal(findBusyCommand([{ commandLine: up }], NOW), "docker up", "an unknown start time is treated as recent");
  assert.equal(findBusyCommand(null, NOW), null);
  assert.equal(findBusyCommand([], NOW), null);
});

test("a held gate lock stops the run; a lock left behind by a dead or old run does not", () => {
  const alive = () => true, dead = () => false;
  const fresh = { pid: 4242, at: NOW - 10 * 60_000 };
  assert.equal(gateLockReason({ dailyLock: fresh, gateLockMtimeMs: null, nowMs: NOW, pidAlive: alive }), "the daily gates are running");
  assert.equal(gateLockReason({ dailyLock: fresh, gateLockMtimeMs: null, nowMs: NOW, pidAlive: dead }), null);
  assert.equal(gateLockReason({ dailyLock: { pid: 4242, at: NOW - DAILY_LOCK_STALE_MS - 1 }, gateLockMtimeMs: null, nowMs: NOW, pidAlive: alive }), null);
  assert.equal(gateLockReason({ dailyLock: null, gateLockMtimeMs: NOW - 60_000, nowMs: NOW, pidAlive: dead }), "the release gate is running");
  assert.equal(gateLockReason({ dailyLock: null, gateLockMtimeMs: NOW - GATE_LOCK_STALE_MS - 1, nowMs: NOW, pidAlive: dead }), null);
  assert.equal(gateLockReason({ dailyLock: null, gateLockMtimeMs: null, nowMs: NOW, pidAlive: alive }), null);
});

// ---- the Jira worker's rebuild lock (apps/jira-worker/src/deploy.ts): while it is held the earlier images must stay ----

const WORKER_REBUILDING = "the Jira worker is rebuilding the local Sand Bench";
/** The lock text the Jira worker writes: its process id and the time it took or last refreshed the lock, as ISO text. */
const workerLock = (msAgo: number, pid: unknown = 4242) => ({ pid, at: new Date(NOW - msAgo).toISOString() });

test("the Jira worker's rebuild lock stops the run while that worker is alive; a lock left by a dead or old worker does not", () => {
  const alive = () => true, dead = () => false;
  assert.equal(workerDeployLockReason(workerLock(10 * 60_000), NOW, alive), WORKER_REBUILDING);
  assert.equal(workerDeployLockReason(workerLock(0), NOW, alive), WORKER_REBUILDING, "taken this moment");
  assert.equal(workerDeployLockReason(workerLock(WORKER_DEPLOY_LOCK_STALE_MS), NOW, alive), WORKER_REBUILDING, "the worker itself still honours a lock of exactly this age");
  assert.equal(workerDeployLockReason(workerLock(10 * 60_000), NOW, dead), null, "the worker that took it is gone");
  assert.equal(workerDeployLockReason(workerLock(WORKER_DEPLOY_LOCK_STALE_MS + 1), NOW, alive), null, "older than the worker's own stale limit");
  assert.equal(workerDeployLockReason(workerLock(24 * 3600_000), NOW, alive), null, "a day old: it never switches the routine off for good");
  // Only the process the lock names is asked about, and only when the lock's time is in range.
  const asked: number[] = [];
  const note = (pid: number) => { asked.push(pid); return true; };
  workerDeployLockReason(workerLock(1000, 777), NOW, note);
  workerDeployLockReason(workerLock(WORKER_DEPLOY_LOCK_STALE_MS + 1, 888), NOW, note);
  assert.deepEqual(asked, [777]);
});

test("a rebuild lock that is missing or cannot be read as one is not held, and no process is asked about", () => {
  const never = () => { throw new Error("pidAlive must not be asked"); };
  const fresh = new Date(NOW - 60_000).toISOString();
  const notLocks: unknown[] = [
    null, undefined, "text", 7, true, [], [{ pid: 4242, at: fresh }], {},
    { pid: 4242 }, { at: fresh },
    { pid: "4242", at: fresh }, { pid: 0, at: fresh }, { pid: -5, at: fresh }, { pid: 1.5, at: fresh }, { pid: NaN, at: fresh }, { pid: null, at: fresh },
    { pid: 4242, at: "not a time" }, { pid: 4242, at: "" }, { pid: 4242, at: null }, { pid: 4242, at: NOW - 60_000 },
    // A time in the future cannot be real (the worker reads such a lock as damaged too).
    { pid: 4242, at: new Date(NOW + 1).toISOString() }, { pid: 4242, at: new Date(NOW + 3600_000).toISOString() },
  ];
  for (const lock of notLocks) assert.equal(workerDeployLockReason(lock, NOW, never), null, JSON.stringify(lock));
});

test("the rebuild lock is read from the file the Jira worker writes; a missing, damaged or unreadable file is no lock", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const base = mkdtempSync(path.join(tmpdir(), "reclaim-worker-lock-"));
  try {
    assert.equal(readWorkerDeployLock(base), null, "no logs folder at all");
    const file = path.join(base, "logs", "jira-worker.deploy.lock");
    mkdirSync(path.dirname(file), { recursive: true });
    assert.equal(readWorkerDeployLock(base), null, "no file");
    for (const damaged of ["", "{not json", "{\"pid\": 4242, \"at\":"]) {
      writeFileSync(file, damaged);
      assert.equal(readWorkerDeployLock(base), null, JSON.stringify(damaged));
      assert.equal(workerDeployLockReason(readWorkerDeployLock(base), Date.now(), () => true), null);
    }
    const lock = { pid: process.pid, at: new Date(Date.now() - 5000).toISOString() };
    writeFileSync(file, JSON.stringify(lock));
    assert.deepEqual(readWorkerDeployLock(base), lock);
    assert.equal(workerDeployLockReason(readWorkerDeployLock(base), Date.now(), () => true), WORKER_REBUILDING);
    assert.equal(workerDeployLockReason(readWorkerDeployLock(base), Date.now(), () => false), null);
    // A folder where the file should be cannot be read as a lock.
    rmSync(file);
    mkdirSync(file);
    assert.equal(readWorkerDeployLock(base), null, "a folder at the lock's path");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("the rebuild lock's path and its stale limit are the Jira worker's own, so the two cannot drift", () => {
  assert.equal(WORKER_DEPLOY_LOCK, "logs/jira-worker.deploy.lock");
  const relative = (root: string, files: { stateFile: string; stopFile: string }) => path.relative(root, pathsFor(root, files).deployLockFile).split(path.sep).join("/");
  const root = path.resolve(import.meta.dirname, "..");
  assert.equal(relative(root, { stateFile: "logs/jira-worker.state.json", stopFile: "logs/jira-worker.stop" }), WORKER_DEPLOY_LOCK);
  // The lock does not follow a state file kept elsewhere, and any checkout gives the same relative path.
  assert.equal(relative(path.resolve(root, "..", "another-checkout"), { stateFile: "elsewhere/state.json", stopFile: "elsewhere/stop" }), WORKER_DEPLOY_LOCK);
  // The stale limit: staleLockMin in deploy.ts, in minutes, and the worker's wiring passes no other value.
  assert.equal(WORKER_DEPLOY_LOCK_STALE_MS, 150 * 60_000);
  const deploy = repoFile("apps", "jira-worker", "src", "deploy.ts");
  const limit = /const staleLockMs = \(o\.staleLockMin \?\? (\d+)\) \* MIN;/.exec(deploy);
  assert.ok(limit, "deploy.ts no longer sets its stale limit the way this test reads it");
  assert.match(deploy, /^const MIN = 60_000;\r?$/m);
  assert.equal(Number(limit[1]) * 60_000, WORKER_DEPLOY_LOCK_STALE_MS);
  assert.ok(!/staleLockMin/.test(repoFile("apps", "jira-worker", "src", "wire.ts")), "the worker passes its own stale limit now: the routine's constant must follow it");
  // The lock's text: the two fields the routine reads.
  assert.ok(deploy.includes("JSON.stringify({ pid: process.pid, at: now().toISOString() })"), "deploy.ts no longer writes { pid, at } into its lock");
});

test("the busy check asks for the Jira worker's rebuild lock, so a run and --check-busy both step aside for it", () => {
  const source = repoFile("scripts", "ops", "docker-reclaim.mjs").split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n");
  const start = source.indexOf("function busyNow(");
  assert.ok(start > 0);
  const body = source.slice(start, source.indexOf("\n}", start));
  // The lock of this checkout, the time now and the real process test; its answer ends the check like a gate's does.
  assert.match(body, /const worker = workerDeployLockReason\(readWorkerDeployLock\(ROOT\), Date\.now\(\), pidAlive\);\s*if \(worker\) return worker;/);
  assert.ok(body.indexOf("workerDeployLockReason(") < body.indexOf("listProcesses()"), "before the slow process list");
  // Both users of the check go through busyNow: the run itself, and --check-busy (asked before Docker is stopped for a compaction).
  const main = source.slice(source.indexOf("function main("));
  assert.match(main, /if \(opts\.checkBusy\) \{\s*const reason = busyNow\(\[\]\);/);
  assert.match(main, /const reason = opts\.force \? "" : busyNow\(result\.notes\);\s*if \(reason\) return finish\("skipped", reason\);/);
  assert.ok(main.indexOf("busyNow(result.notes)") < main.indexOf("prunePlan("), "asked before anything is pruned");
});

test("sizes are read the way Docker prints them (decimal units) and printed back readably", () => {
  assert.equal(toBytes("16GB"), 16e9);
  assert.equal(toBytes("88.03kB (0%)"), 88030);
  assert.equal(toBytes("961MB"), 961e6);
  assert.equal(toBytes("0B"), 0);
  assert.equal(toBytes("n/a"), 0);
  assert.deepEqual([formatBytes(16e9), formatBytes(1.26e9), formatBytes(340e6), formatBytes(88030), formatBytes(0)], ["16.0 GB", "1.3 GB", "340 MB", "88 kB", "0 B"]);
});

test("the freed amount is read from both prune output formats, and is 0 when a command reports none", () => {
  assert.equal(reclaimedBytes("Deleted Images:\nuntagged: x\n\nTotal reclaimed space: 1.5GB"), 1.5e9);
  assert.equal(reclaimedBytes("ID\tRECLAIMABLE\tSIZE\nabc\ttrue\t512MB\nTotal:\t512MB"), 512e6);
  assert.equal(reclaimedBytes("Deleted Networks:\nold_default"), 0);
  assert.equal(reclaimedBytes(""), 0);
});

const DF = [
  `{"Active":"7","Reclaimable":"88.03kB (0%)","Size":"16GB","TotalCount":"8","Type":"Images"}`,
  `{"Active":"27","Reclaimable":"0B (0%)","Size":"2.859GB","TotalCount":"27","Type":"Containers"}`,
  `{"Active":"9","Reclaimable":"23.37kB (0%)","Size":"961MB","TotalCount":"10","Type":"Local Volumes"}`,
  `{"Active":"0","Reclaimable":"0B","Size":"0B","TotalCount":"0","Type":"Build Cache"}`,
].join("\n");

test("docker system df output becomes rows with byte counts; other lines are ignored", () => {
  const rows = parseDf(`WARNING: something\n${DF}\n`);
  assert.deepEqual(rows.map((r) => r.type), ["Images", "Containers", "Local Volumes", "Build Cache"]);
  assert.deepEqual(rows[0], { type: "Images", count: 8, active: 7, bytes: 16e9, reclaimableBytes: 88030 });
  assert.equal(usedBytes(rows), 16e9 + 2.859e9 + 961e6);
  assert.deepEqual(parseDf("error during connect"), []);
});

test("the log line says what was reclaimed, what Docker uses now, and the size of the disk file", () => {
  const line = summaryLine({
    status: "reclaimed", reclaimedBytes: 1.6e9, diskFileBytes: 139.7e9, after: parseDf(DF),
    steps: [{ what: "stopped containers", ok: true, bytes: 0 }, { what: "unused images", ok: true, bytes: 1.5e9 }, { what: "unused networks", ok: true, bytes: 0 }, { what: "build cache", ok: true, bytes: 100e6 }],
  });
  assert.equal(line, "reclaimed 1.6 GB (stopped containers 0 B, unused images 1.5 GB, unused networks 0 B, build cache 100 MB); Docker now uses 19.8 GB; disk file 139.7 GB");
});

test("a skip, a dry run and a failure are each named as what they are, never as a clean run", () => {
  assert.equal(summaryLine({ status: "skipped", reason: "the daily gates are running" }), "skipped: the daily gates are running");
  const dry = summaryLine({ status: "dry-run", before: parseDf(DF) });
  assert.match(dry, /^dry run, nothing removed: reclaimable now images 88 kB, containers 0 B, build cache 0 B \(volumes are never removed\)$/);
  const failed = summaryLine({ status: "failed", reclaimedBytes: 0, steps: [{ what: "unused images", ok: false, bytes: 0, error: "daemon timeout" }] });
  assert.match(failed, /^FAILED, reclaimed 0 B \(unused images FAILED\); errors: unused images: daemon timeout$/);
  assert.equal(summaryLine({ status: "failed", reason: "the docker command was not found on PATH", steps: [] }), "FAILED: the docker command was not found on PATH");
});

test("a dry run names the projects whose stopped containers would stay, and a stack that is down shows in the log line", () => {
  const note = "kept 43 stopped container(s) of gavriq-test-engine: start them with docker compose up -d";
  const dry = summaryLine({ status: "dry-run", before: parseDf(DF), keepProjects: ["gavriq-test-engine", "sand-bench-enterprise"], notes: [note] });
  assert.equal(dry, `dry run, nothing removed: reclaimable now images 88 kB, containers 0 B, build cache 0 B (volumes are never removed); stopped containers of gavriq-test-engine, sand-bench-enterprise are kept; note: ${note}`);
  assert.ok(!summaryLine({ status: "dry-run", before: parseDf(DF), keepProjects: [] }).includes("are kept"), "nothing is protected, so nothing is claimed");
  const run = summaryLine({ status: "reclaimed", reclaimedBytes: 0, steps: [{ what: "stopped containers", ok: true, bytes: 0 }], notes: [note] });
  assert.equal(run, `reclaimed 0 B (stopped containers 0 B); note: ${note}`);
});

test("the log keeps only its newest lines", () => {
  const text = "a\nb\nc\nd\n";
  assert.equal(trimLog(text, 2), "c\nd\n");
  assert.equal(trimLog(text, 4), text);
  assert.equal(trimLog("", 2), "");
});

test("the scheduled task runs the routine every 5 minutes by default, one instance at a time", () => {
  const ps1 = repoFile("scripts", "ops", "register-docker-reclaim.ps1");
  assert.match(ps1, /\[int\]\$Minutes = 5\b/);
  assert.match(ps1, /GAVRIQ-TestEngine-DockerReclaim/, "its own task, not Sand Bench's");
  assert.match(ps1, /scripts\\ops\\docker-reclaim\.mjs/);
  assert.match(ps1, /-MultipleInstances IgnoreNew/);
  assert.match(ps1, /-RepetitionInterval \(New-TimeSpan -Minutes \$Minutes\)/);
  assert.ok(!/RunLevel\s+Highest/i.test(ps1), "the routine needs no administrator rights and must not ask for them");
});

test("the routine is wired to npm and its source has no volume or system prune", () => {
  const scripts = JSON.parse(repoFile("package.json")).scripts as Record<string, string>;
  assert.equal(scripts["ops:docker-reclaim"], "node scripts/ops/docker-reclaim.mjs");
  assert.equal(scripts["ops:docker-reclaim:dry"], "node scripts/ops/docker-reclaim.mjs --dry-run");
  const source = repoFile("scripts", "ops", "docker-reclaim.mjs").split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n");
  assert.ok(!/["'`]volume["'`]\s*,\s*["'`]prune/.test(source) && !/--volumes/.test(source), "no volume prune anywhere in the code");
  assert.ok(!/["'`]system["'`]\s*,\s*["'`]prune/.test(source), "docker system prune is not used");
});

test("worker temp cleanup lists only old browser profile folders at the top of /tmp, with no shell", () => {
  const args = workerTempCleanupArgs();
  assert.equal(args[0], "find", "find runs directly, not through a shell");
  assert.ok(!args.includes("sh") && !args.includes("-c") && !args.includes("-exec") && !args.includes("rm"), "listing only: no shell and no removal");
  assert.deepEqual(args.slice(0, 4), ["find", "/tmp", "-maxdepth", "1"], "only the top level of /tmp");
  assert.ok(args.includes("-mmin") && args.includes("+10"), "only folders untouched for 10 minutes");
  const names = args.filter((_, i) => args[i - 1] === "-name");
  assert.deepEqual(names, ["playwright_*profile*", "org.chromium.*", "playwright-artifacts-*"], "only browser profile names are matched");
  assert.throws(() => workerTempCleanupArgs(1), ReclaimArgError, "a very short age is refused");
});

test("a worker folder is removed only when it is a browser profile and no live process uses it", () => {
  assert.ok(isRemovableWorkerTempPath("/tmp/playwright_firefoxdev_profile-HiH0M5"));
  assert.ok(isRemovableWorkerTempPath("/tmp/org.chromium.Chromium.1MEtXL"));
  for (const bad of ["/tmp", "/tmp/gte-evidence", "/tmp/node-compile-cache", "/tmp/playwright_x_profile/../../etc", "/etc/passwd", "/tmp/a/playwright_x_profile", "", null]) {
    assert.equal(isRemovableWorkerTempPath(bad as never), false, String(bad));
  }
  const found = "/tmp/playwright_firefoxdev_profile-OLD\n/tmp/playwright_firefoxdev_profile-LIVE\n/tmp/gte-evidence\n";
  const live = "firefox\0-profile\0/tmp/playwright_firefoxdev_profile-LIVE\0-juggler-pipe\0";
  assert.deepEqual(removableWorkerTempPaths(found, live), ["/tmp/playwright_firefoxdev_profile-OLD"], "the live browser's folder and non-profile folders stay");
});

test("a second reclaim running at the same time (this repo's or Sand Bench's) makes this run step aside", () => {
  const procs = [
    { commandLine: 'conhost.exe --headless "C:\\node.exe" "D:\\sand-bench-enterprise\\scripts\\ops\\docker-reclaim.mjs"', pid: 10 },
    { commandLine: '"C:\\node.exe" "D:\\gavriq-test-engine\\scripts\\ops\\docker-reclaim.mjs"', pid: 11 },
    { commandLine: "node scripts/other.mjs", pid: 12 },
  ];
  assert.equal(otherReclaimRunning(procs, 11, 99), true, "the console and node of the other instance are both there");
  assert.equal(otherReclaimRunning([procs[0]!, procs[1]!], 11, 10), false, "this run and its own parent console are not another run");
  assert.equal(otherReclaimRunning([procs[2]!], 11, 10), false);
  assert.equal(otherReclaimRunning(null, 1, 2), false);
});

test("a skipped run leaves last.json alone, so the loops keep the last real figures for how much room Docker has", () => {
  assert.equal(writesLastJson({ status: "skipped" }), false);
  for (const status of ["reclaimed", "failed", "dry-run", "nothing"]) assert.equal(writesLastJson({ status }), true, status);
});

test("the loops read Docker's free room from the newest last.json that carries figures, not from an empty one a skipped run left", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { dockerRoomGb, reclaimLastPath } = await import("../scripts/ops/reclaim-last.mjs");
  const base = mkdtempSync(path.join(tmpdir(), "reclaim-last-"));
  const put = (root: string, body: object, ageSeconds: number) => {
    const dir = path.join(base, root, "logs", "docker-reclaim"); mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "last.json"); writeFileSync(file, JSON.stringify(body));
    const t = new Date(Date.now() - ageSeconds * 1000); utimesSync(file, t, t); return file;
  };
  try {
    const own = path.join(base, "own"), sib = path.join(base, "sibling");
    const real = { status: "reclaimed", before: [{ bytes: 30e9 }], after: [{ bytes: 30e9 }], diskFileBytes: 50e9 };
    const own1 = put("own", real, 300);
    const sib1 = put("sibling", { status: "skipped", before: [], after: [], diskFileBytes: 50e9 }, 10);
    assert.equal(reclaimLastPath(own, sib), own1, "the newer file is an empty skip: use the older one that has figures");
    assert.equal(Math.round(dockerRoomGb(own, sib)), 20);
    put("sibling", { ...real, after: [{ bytes: 45e9 }] }, 5);
    assert.equal(reclaimLastPath(own, sib), sib1, "when the newer one has figures it wins");
    assert.equal(Math.round(dockerRoomGb(own, sib)), 5);
    assert.equal(dockerRoomGb(path.join(base, "none"), path.join(base, "none2")), Infinity, "nothing written yet: unknown");
  } finally { rmSync(base, { recursive: true, force: true }); }
});
