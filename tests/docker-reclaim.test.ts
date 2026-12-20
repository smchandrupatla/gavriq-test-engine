// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The Test Engine copy of the Docker space reclaim (scripts/ops/docker-reclaim.mjs), a fork of Sand Bench KAN-2766. No Docker is run
// here: only the routine's decisions are. They matter because the routine deletes things unattended, every 30
// minutes: it must never touch a volume (the databases), never prune under a build or a gate, and report truthfully.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BUSY_WINDOW_MS, DAILY_LOCK_STALE_MS, DEFAULT_MIN_AGE, GATE_LOCK_STALE_MS, ReclaimArgError,
  busyReason, findBusyCommand, formatBytes, gateLockReason, otherReclaimRunning, parseArgs, parseDf, prunePlan, reclaimedBytes, summaryLine, toBytes, trimLog, usedBytes, writesLastJson, workerTempCleanupArgs, isRemovableWorkerTempPath, removableWorkerTempPaths,
} from "../scripts/ops/docker-reclaim.mjs";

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

test("the grace period is passed to every command as an until filter, and 0 removes it", () => {
  for (const step of prunePlan("10m").slice(0, 4)) assert.deepEqual(step.args.slice(-2), ["--filter", "until=10m"]);
  for (const step of prunePlan("0")) assert.ok(!step.args.includes("--filter"));
});

test("options: defaults, the environment setting, and the command line winning over it", () => {
  assert.deepEqual(parseArgs([], {}), { dryRun: false, force: false, checkBusy: false, minAge: DEFAULT_MIN_AGE });
  assert.equal(parseArgs([], { DOCKER_RECLAIM_MIN_AGE: "45m" }).minAge, "45m");
  assert.deepEqual(parseArgs(["--dry-run", "--force", "--min-age=0"], { DOCKER_RECLAIM_MIN_AGE: "45m" }), { dryRun: true, force: true, checkBusy: false, minAge: "0" });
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
