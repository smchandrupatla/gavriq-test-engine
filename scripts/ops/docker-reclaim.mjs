// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Docker space reclaim for a development host, kept in the Test Engine so it runs whether or not the Sand Bench stack, its checkout or
// its scheduled task is there. A fork of Sand Bench's scripts/ops/docker-reclaim.mjs (KAN-2766 / IMP-OPS021) with the same safety rules.
// One run removes what nothing is using (stopped containers, images no container uses, unused networks, the build cache and the build
// history records) and never a volume, because the databases live in volumes. It also clears the old browser profile folders in every
// test-engine worker. Started every few minutes by the Windows scheduled task GAVRIQ-TestEngine-DockerReclaim
// (scripts/ops/register-docker-reclaim.ps1); by hand: npm run ops:docker-reclaim.
//
//   node scripts/ops/docker-reclaim.mjs              one run
//   node scripts/ops/docker-reclaim.mjs --dry-run    report what a run would do; removes nothing
//   node scripts/ops/docker-reclaim.mjs --force      run even while a gate, a build or the Jira worker's rebuild is in flight
//   node scripts/ops/docker-reclaim.mjs --min-age=0  no grace period (default 10m; also DOCKER_RECLAIM_MIN_AGE)
//   node scripts/ops/docker-reclaim.mjs --check-busy exit 3 when a gate, a build or the Jira worker's rebuild is in flight, 0 when idle; prunes nothing
//
// Stopped containers of the long-lived compose projects (DEFAULT_KEEP_PROJECTS below) are never removed, however old they are. The
// grace period counts from when a container was CREATED, not from when it stopped, so before this rule a Windows restart, a Docker
// Desktop restart or a disk compaction was enough: the next run removed every container of the stopped stacks and then, because no
// container used them any more, every image. That deleted the whole local stack on 2026-12-20 and again on 2026-12-22, and a rebuild
// takes about an hour. The images now stay because the stopped containers still refer to them. A run that finds such a stack stopped
// says so in its notes ("kept 43 stopped container(s) of gavriq-test-engine: start them with docker compose up -d"); it never starts
// anything itself. The environment variable DOCKER_RECLAIM_KEEP_PROJECTS (names separated by commas) replaces the list; set to an
// empty value it protects none, which is the old behaviour. `--dry-run` names the protected projects and records the commands a run
// would use in last.json.
//
// A run is skipped, not failed, when Docker is not running, when a gate holds its lock (the daily gates, the release
// gate), when the Jira worker holds its rebuild lock (logs/jira-worker.deploy.lock of this checkout, with a live process
// and a time at most 150 minutes old) or when a build or deploy command started in the last hour is still running: pruning
// then would delete images that were just built or are about to be started again. The worker's lock matters after its
// `compose up` has ended: until the rebuilt stack has answered, the images it tagged to go back to are used by no
// container. Result: logs/docker-reclaim/reclaim.log (one line per run)
// and last.json. A run frees space inside Docker's virtual disk; on Docker Desktop the disk file on Windows only
// shrinks when it is compacted with Docker stopped, which this routine never does (it reports the gap instead).
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Default grace period: nothing younger than this is removed, so an image built a moment ago survives until it is started. */
export const DEFAULT_MIN_AGE = "10m";
/** A build or deploy command counts as "in flight" only this long, so a `compose up` left attached all day does not switch the routine off. */
export const BUSY_WINDOW_MS = 60 * 60_000;
/** The same limits the gates apply to their own locks (scripts/gate/daily-gates.mjs, scripts/deploy/release-gate.sh). */
export const DAILY_LOCK_STALE_MS = 6 * 3600_000;
export const GATE_LOCK_STALE_MS = 120 * 60_000;
/**
 * The Jira worker's rebuild lock, relative to the checkout, with forward slashes: `deployLockFile` of pathsFor() in
 * apps/jira-worker/src/wire.ts. tests/docker-reclaim.test.ts compares the two, so they cannot drift.
 */
export const WORKER_DEPLOY_LOCK = "logs/jira-worker.deploy.lock";
/**
 * The age at which the Jira worker itself takes that lock over as stale: `staleLockMin` in apps/jira-worker/src/deploy.ts,
 * default 150 minutes, and the worker passes no other value. A live rebuild rewrites the lock's time after each long step.
 */
export const WORKER_DEPLOY_LOCK_STALE_MS = 150 * 60_000;
/** reclaim.log keeps this many lines: about two months of half-hourly runs. */
export const MAX_LOG_LINES = 3000;
/** The long-lived compose projects of this host. Their stopped containers are never removed, so their images never count as unused. */
export const DEFAULT_KEEP_PROJECTS = ["gavriq-test-engine", "sand-bench-enterprise", "gavriq-ftp-desk", "gavriq-kafka-desk", "gavriq-mq-desk", "gavriq-api-desk", "gpw-stage", "gavriq-sfs-platform", "sbe-sfs-preprod"];
/** The label docker compose puts on every container it creates; its value is the project name. */
export const COMPOSE_PROJECT_LABEL = "com.docker.compose.project";
/** What docker compose accepts as a project name. No other text is ever put into a docker filter. */
const COMPOSE_PROJECT_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** A bad command-line option or setting. Thrown before anything runs, so a typo never reaches a docker command. */
export class ReclaimArgError extends Error {}

/**
 * Reads the compose projects to protect from the value of DOCKER_RECLAIM_KEEP_PROJECTS (names separated by commas).
 * Not set: the default list. Set but empty: none. A name docker compose would not accept throws ReclaimArgError: such a name can match
 * no container, so a typo would silently protect nothing.
 */
export function parseKeepProjects(value) {
  if (value === undefined || value === null) return [...DEFAULT_KEEP_PROJECTS];
  if (String(value).trim() === "") return [];
  const names = String(value).split(",").map((name) => name.trim());
  const bad = names.find((name) => !COMPOSE_PROJECT_NAME.test(name));
  if (bad !== undefined) throw new ReclaimArgError(`"${bad}" in DOCKER_RECLAIM_KEEP_PROJECTS is not a compose project name (lower-case letters, digits, - and _, separated by commas; for example gavriq-test-engine,sand-bench-enterprise)`);
  return [...new Set(names)];
}

/**
 * Reads the options of one run from the command line and the environment.
 * Returns { dryRun, force, checkBusy, minAge, keepProjects }. minAge is "0" (no grace period) or a number with s, m or h; anything else
 * throws ReclaimArgError, because the value is passed into a docker `until=` filter. keepProjects comes from parseKeepProjects.
 */
export function parseArgs(argv, env = {}) {
  const opts = { dryRun: false, force: false, checkBusy: false, minAge: env.DOCKER_RECLAIM_MIN_AGE || DEFAULT_MIN_AGE, keepProjects: parseKeepProjects(env.DOCKER_RECLAIM_KEEP_PROJECTS) };
  for (const arg of argv) {
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--check-busy") opts.checkBusy = true;
    else if (arg.startsWith("--min-age=")) opts.minAge = arg.slice("--min-age=".length);
    else throw new ReclaimArgError(`unknown option ${arg} (use --dry-run, --force, --check-busy, --min-age=<n>s|m|h|0)`);
  }
  if (!/^(0|[1-9]\d{0,4}[smh])$/.test(opts.minAge)) throw new ReclaimArgError(`min age "${opts.minAge}" is not 0 or a number followed by s, m or h (for example 10m)`);
  return opts;
}

/**
 * The docker commands of one run, in the order they must run: stopped containers go first, because an image is
 * "unused" only once no container, running or stopped, refers to it. There is no volume command and no `--volumes`
 * flag here, and tests/docker-reclaim.test.ts fails if one is ever added.
 *
 * No command can match a stopped container of a project in keepProjects. Docker has no way to say "not this project and not that
 * one" in one prune: given several `label!=<label>=<name>` filters it spares only a container that carries all of them, and no container
 * belongs to two projects, so two or more of them protect nothing (moby daemon/prune.go matchLabels, read at v28.5 and v29.0). So the
 * first command takes only containers that belong to no compose project at all (`label!=<label>`, the label name with no value), and each
 * other project that has stopped containers right now (stoppedProjects) gets a command of its own that names it. A project in
 * keepProjects is never named, and neither is a name compose would not use. With nothing to keep, it is the one plain prune it used to be.
 */
export function prunePlan(minAge = DEFAULT_MIN_AGE, keepProjects = DEFAULT_KEEP_PROJECTS, stoppedProjects = []) {
  const until = minAge === "0" ? [] : ["--filter", `until=${minAge}`];
  const containers = (what, ...filter) => ({ what, args: ["container", "prune", "-f", ...until, ...filter] });
  const others = [...new Set(stoppedProjects)].filter((p) => typeof p === "string" && COMPOSE_PROJECT_NAME.test(p) && !keepProjects.includes(p)).sort();
  return [
    ...(keepProjects.length === 0 ? [containers("stopped containers")] : [
      containers("stopped containers", "--filter", `label!=${COMPOSE_PROJECT_LABEL}`),
      ...others.map((p) => containers(`stopped containers of ${p}`, "--filter", `label=${COMPOSE_PROJECT_LABEL}=${p}`)),
    ]),
    { what: "unused images", args: ["image", "prune", "-a", "-f", ...until] },
    { what: "unused networks", args: ["network", "prune", "-f", ...until] },
    { what: "build cache", args: ["builder", "prune", "-a", "-f", ...until] },
    // The records of past builds (`docker buildx history ls`). This command has no age filter and no --force.
    { what: "build history", args: ["buildx", "history", "rm", "--all"] },
  ];
}

/** Lists the ids of the containers a prune could take: every state that is not running. Reads only. */
export const STOPPED_LIST_ARGS = ["ps", "-a", "-q", "--filter", "status=exited", "--filter", "status=created", "--filter", "status=dead"];
/** What `docker inspect` prints for each of them: its compose project (empty when it has none), a bar, its restart policy. */
export const STOPPED_INSPECT_FORMAT = `{{index .Config.Labels "${COMPOSE_PROJECT_LABEL}"}}|{{.HostConfig.RestartPolicy.Name}}`;
/** Restart policies that mean the container is meant to be running: Docker brings it back by itself after a crash or a restart. */
const MEANT_TO_RUN = new Set(["always", "unless-stopped"]);

/**
 * Turns the lines `docker inspect --format STOPPED_INSPECT_FORMAT` printed into [{ project, restart }]. A line of any other shape (an
 * error about a container that went away meanwhile, a project name compose would not use) is dropped, so its container is never named.
 */
export function parseStopped(output) {
  const rows = [];
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const m = line.trim().match(/^([a-z0-9][a-z0-9_-]*)?\|(no|always|unless-stopped|on-failure)?$/);
    if (m) rows.push({ project: m[1] ?? "", restart: m[2] ?? "no" });
  }
  return rows;
}

/**
 * One note per protected project that has stopped containers which are meant to be running (restart policy always or unless-stopped):
 * the stack is down and a person has to start it, because this routine never starts anything. Containers that ran once and finished
 * (a migration, a seeder) are not counted. Takes parseStopped rows and the protected projects; returns the notes, in name order.
 */
export function keptStackNotes(stopped, keepProjects) {
  const counts = new Map();
  for (const c of stopped ?? []) {
    if (keepProjects.includes(c.project) && MEANT_TO_RUN.has(c.restart)) counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
  }
  return [...counts.keys()].sort().map((project) => `kept ${counts.get(project)} stopped container(s) of ${project}: start them with docker compose up -d`);
}

/** A worker's browser leaves a profile folder in /tmp for every case and never removes it; only folders this old are cleared, so one a running case still uses is left alone. */
export const WORKER_TEMP_MIN_AGE_MINUTES = 10;
/** Name that picks the test-engine worker containers (docker ps --filter name=). */
export const WORKER_CONTAINER_FILTER = "test-engine-worker";

/** The only paths a worker clean-up may remove: browser profile and scratch folders directly under /tmp. */
const WORKER_TEMP_PATH = /^\/tmp\/(?:playwright_[\w.-]*profile[\w.-]*|playwright-artifacts-[\w.-]+|org\.chromium\.[\w.-]+)$/;
/** True when this is a folder a worker clean-up is allowed to remove. */
export const isRemovableWorkerTempPath = (p) => typeof p === "string" && WORKER_TEMP_PATH.test(p) && !p.includes("..");

/**
 * Lists, without removing anything, the browser profile folders at the top of one worker's /tmp that have not changed for
 * `minutes`. docker runs `find` directly, not through a shell. Evidence, results and the compile cache are never matched.
 */
export function workerTempCleanupArgs(minutes = WORKER_TEMP_MIN_AGE_MINUTES) {
  if (!Number.isInteger(minutes) || minutes < 5) throw new ReclaimArgError(`worker temp age ${minutes} must be a whole number of minutes, at least 5`);
  return ["find", "/tmp", "-maxdepth", "1", "(", "-name", "playwright_*profile*", "-o", "-name", "org.chromium.*", "-o", "-name", "playwright-artifacts-*", ")", "-mmin", `+${minutes}`, "-print"];
}
/** Command that prints the command lines of every process in a worker (arguments are NUL-separated), to see which profile folders a live browser still uses. */
export const WORKER_LIVE_ARGS = ["find", "/proc", "-maxdepth", "2", "-name", "cmdline", "-exec", "cat", "{}", "+"];
/**
 * From the folders found and the command lines of the live processes, the folders safe to remove: valid temp paths that no live process
 * mentions. A pooled browser keeps one profile folder for hours, and its top folder may not change for a long time, so age alone is not enough.
 */
export function removableWorkerTempPaths(found, liveCommandLines) {
  const live = String(liveCommandLines ?? "").replace(/\0/g, " ");
  return String(found ?? "").split(/\r?\n/).map((p) => p.trim()).filter((p) => isRemovableWorkerTempPath(p) && !live.includes(p));
}

/**
 * True when another docker-reclaim.mjs is running: this repo's or Sand Bench's, started by either scheduled task or by a loop. Two prunes at once
 * make docker refuse the second ("a prune operation is already running"), so the second run steps aside instead of failing.
 * Takes [{ commandLine, pid }], this process's id and its parent's (the headless console that started it also carries the script's name).
 */
export function otherReclaimRunning(processes, selfPid, parentPid) {
  return (processes ?? []).some((p) => p.pid !== selfPid && p.pid !== parentPid && /docker-reclaim\.mjs/i.test(String(p.commandLine ?? "")));
}

const DOCKER_PROGRAMS = new Set(["docker", "docker-compose", "docker-buildx", "com.docker.cli"]);
// Words that only lead to the real command (`docker compose up`, `docker image pull`).
const DOCKER_GROUPS = new Set(["compose", "buildx", "builder", "image"]);
// Commands that create images or start a stack: a prune while one runs can delete what it just made or needs next.
const BUSY_COMMANDS = new Set(["build", "bake", "pull", "load", "import", "up"]);
// Commands that end the search: whatever follows them belongs to the container or to another tool
// (`docker exec api npm run build` is not a build).
const OTHER_COMMANDS = new Set(["exec", "run", "logs", "ps", "inspect", "stats", "events", "cp", "system", "container", "network",
  "volume", "version", "info", "context", "start", "stop", "restart", "rm", "rmi", "kill", "wait", "attach", "port", "top", "down",
  "config", "images", "prune", "ls", "tag", "push", "save", "history", "create", "watch", "login", "logout", "search", "scout", "desktop"]);
const DEPLOY_SCRIPT = /scripts[\\/]deploy[\\/][\w.-]+\.(?:ps1|sh|mjs|bat)/i;
// A deploy script counts only when one of these runs it. A program that merely mentions the path (an editor, an
// agent whose prompt quotes it) is not a deploy.
const SCRIPT_RUNNERS = new Set(["powershell", "pwsh", "bash", "sh", "cmd", "node", "wsl"]);

/**
 * Says why one process means Docker is busy building or deploying, or null when it does not.
 * Takes the process's full command line. Busy means a docker build, pull, load or `compose up`, or a shell running
 * any script under scripts/deploy/ (the release gate, rebuild-and-deploy, local-up). Used by findBusyCommand.
 */
export function busyReason(commandLine) {
  const tokens = (String(commandLine ?? "").match(/"[^"]*"|\S+/g) ?? []).map((t) => t.replace(/^"|"$/g, ""));
  if (!tokens.length) return null;
  const program = tokens[0].split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");
  if (DOCKER_PROGRAMS.has(program)) {
    for (const token of tokens.slice(1)) {
      const word = token.toLowerCase();
      if (word.startsWith("-") || DOCKER_GROUPS.has(word)) continue;
      if (BUSY_COMMANDS.has(word)) return `docker ${word}`;
      if (OTHER_COMMANDS.has(word)) return null;
      // Anything else is the value of an option (`-f docker-compose.yml`): keep looking.
    }
    return null;
  }
  if (!SCRIPT_RUNNERS.has(program)) return null;
  const script = tokens.slice(1).join(" ").match(DEPLOY_SCRIPT);
  return script ? script[0].replace(/\\/g, "/") : null;
}

/**
 * Looks through the running processes for a build or deploy in flight.
 * Takes [{ commandLine, startedMs }] and the current time; returns the reason of the first match that started inside
 * the window, or null. A process with no known start time is treated as recent.
 */
export function findBusyCommand(processes, nowMs, windowMs = BUSY_WINDOW_MS) {
  for (const p of processes ?? []) {
    const reason = busyReason(p.commandLine);
    if (reason && (!Number.isFinite(p.startedMs) || nowMs - p.startedMs < windowMs)) return reason;
  }
  return null;
}

/**
 * Says which gate is running, or null. The same test scripts/pr-merger/poll.mjs applies before it touches the
 * working tree: the daily gates' lock needs a live process and an age under six hours; the release gate's lock
 * directory must be younger than two hours. A lock left behind by a killed run is ignored, so it cannot switch
 * the routine off for good.
 * Takes { dailyLock: { pid, at } | null, gateLockMtimeMs: number | null, nowMs, pidAlive(pid) }.
 */
export function gateLockReason({ dailyLock, gateLockMtimeMs, nowMs, pidAlive }) {
  if (dailyLock?.pid && nowMs - Number(dailyLock.at ?? 0) < DAILY_LOCK_STALE_MS && pidAlive(dailyLock.pid)) return "the daily gates are running";
  if (Number.isFinite(gateLockMtimeMs) && nowMs - gateLockMtimeMs < GATE_LOCK_STALE_MS) return "the release gate is running";
  return null;
}

/**
 * Says that the Jira worker is rebuilding the local Sand Bench, or null. The worker holds its rebuild lock from before the
 * build until the rebuilt stack has answered (or the earlier images have been brought back), which is longer than its
 * `compose up` is a running command: the earlier images it tagged `:jira-worker-previous` are used by no container in that
 * time, and a prune would delete the only way back. Held means all three: the lock reads as the worker writes it
 * ({ pid, at: ISO time }), its time is not in the future and not older than the worker's own stale limit, and its
 * process is alive. Anything else is not held, so a lock left by a dead or old worker cannot switch the routine off for
 * good (the rule of gateLockReason).
 * Takes the parsed lock (anything), the time now in ms and pidAlive(pid).
 */
export function workerDeployLockReason(lock, nowMs, pidAlive) {
  if (lock === null || typeof lock !== "object" || Array.isArray(lock)) return null;
  if (!Number.isInteger(lock.pid) || lock.pid <= 0 || typeof lock.at !== "string") return null;
  const age = nowMs - Date.parse(lock.at);
  if (!(age >= 0 && age <= WORKER_DEPLOY_LOCK_STALE_MS)) return null;
  return pidAlive(lock.pid) ? "the Jira worker is rebuilding the local Sand Bench" : null;
}

const UNIT_BYTES = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };

/** Turns a size as Docker prints it ("16GB", "88.03kB", "0B") into bytes. Docker's units are decimal. Unreadable text is 0. */
export function toBytes(text) {
  const m = String(text ?? "").match(/([\d.]+)\s*([kKMGT]?B)/);
  return m ? Math.round(Number(m[1]) * UNIT_BYTES[m[2].toUpperCase()]) : 0;
}

/** Prints bytes the way the log shows them: "1.2 GB", "340 MB", "0 B". */
export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} kB`;
  return `${n} B`;
}

/** Reads how much one prune command freed from its output ("Total reclaimed space: 1.2GB", or "Total: 1.2GB" for the build cache). 0 when it says nothing. */
export function reclaimedBytes(output) {
  const m = String(output ?? "").match(/Total(?: reclaimed space)?:\s*([\d.]+\s*[kKMGT]?B)/);
  return m ? toBytes(m[1]) : 0;
}

/**
 * Parses `docker system df --format "{{json .}}"` (one JSON object per line) into
 * [{ type, count, active, bytes, reclaimableBytes }]. Lines that are not JSON are skipped.
 */
export function parseDf(output) {
  const rows = [];
  for (const line of String(output ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    try {
      const r = JSON.parse(line);
      rows.push({ type: r.Type, count: Number(r.TotalCount) || 0, active: Number(r.Active) || 0, bytes: toBytes(r.Size), reclaimableBytes: toBytes(r.Reclaimable) });
    } catch { /* not a df row */ }
  }
  return rows;
}

/** Total bytes Docker says it uses, from parseDf rows. */
export const usedBytes = (rows) => (rows ?? []).reduce((sum, r) => sum + r.bytes, 0);

/**
 * The one line a run adds to reclaim.log. Takes the run's result object (see main) and returns text without a
 * timestamp. It names a skip or a failure plainly, and ends with the size of Docker's disk file when that is known,
 * because that file, not Docker's own total, is what fills the Windows drive.
 */
export function summaryLine(result) {
  const disk = result.diskFileBytes ? `; disk file ${formatBytes(result.diskFileBytes)}` : "";
  const notes = result.notes?.length ? `; note: ${result.notes.join("; ")}` : "";
  if (result.status === "skipped") return `skipped: ${result.reason}${disk}`;
  if (result.status === "dry-run") {
    const parts = (result.before ?? []).filter((r) => r.type !== "Local Volumes").map((r) => `${r.type.toLowerCase()} ${formatBytes(r.reclaimableBytes)}`);
    // Docker's own "reclaimable" figure counts the protected stacks' stopped containers too, so the line says they would stay.
    const kept = result.keepProjects?.length ? `; stopped containers of ${result.keepProjects.join(", ")} are kept` : "";
    return `dry run, nothing removed: reclaimable now ${parts.join(", ") || "unknown"} (volumes are never removed)${kept}${disk}${notes}`;
  }
  // A failure before any prune ran (docker is not installed) has no steps to list, only its reason.
  if (result.status === "failed" && !result.steps?.length) return `FAILED: ${result.reason}${disk}`;
  const steps = (result.steps ?? []).map((s) => `${s.what} ${s.ok ? formatBytes(s.bytes) : "FAILED"}`).join(", ");
  const used = result.after?.length ? `; Docker now uses ${formatBytes(usedBytes(result.after))}` : "";
  const failed = (result.steps ?? []).filter((s) => !s.ok).map((s) => `${s.what}: ${s.error}`).join(" | ");
  return `${result.status === "failed" ? "FAILED, " : ""}reclaimed ${formatBytes(result.reclaimedBytes)} (${steps})${used}${disk}${failed ? `; errors: ${failed}` : ""}${notes}`;
}

/** Keeps the newest maxLines lines of the log text, so the file cannot grow without limit. */
export function trimLog(text, maxLines = MAX_LOG_LINES) {
  const lines = String(text ?? "").split("\n");
  const body = lines[lines.length - 1] === "" ? lines.slice(0, -1) : lines;
  return body.length <= maxLines ? String(text ?? "") : `${body.slice(-maxLines).join("\n")}\n`;
}

// ---- everything below talks to the machine: docker, the process list, the lock files, the log ----

/** Runs one docker command and returns { ok, output, error }. Never throws; a missing docker program is reported as notInstalled. */
function docker(args, timeoutMs = 10 * 60_000) {
  const r = spawnSync("docker", args, { encoding: "utf8", timeout: timeoutMs, windowsHide: true });
  if (r.error) return { ok: false, output: "", error: r.error.code === "ENOENT" ? "the docker command was not found on PATH" : r.error.message, notInstalled: r.error.code === "ENOENT" };
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  return { ok: r.status === 0, output, error: r.status === 0 ? "" : (output.split(/\r?\n/).pop() || `exit ${r.status}`) };
}

/**
 * Lists the machine's processes as [{ commandLine, startedMs }] for findBusyCommand. Windows only (one PowerShell
 * query); elsewhere, and when the query fails, it returns null and the run relies on the gate locks and the grace
 * period alone.
 */
function listProcesses() {
  if (process.platform !== "win32") return null;
  const query = "Get-CimInstance Win32_Process | Where-Object CommandLine | ForEach-Object { [pscustomobject]@{ c = $_.CommandLine; t = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(); p = $_.ProcessId } } | ConvertTo-Json -Compress";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], { encoding: "utf8", timeout: 60_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return null;
  try {
    const rows = JSON.parse(r.stdout);
    return (Array.isArray(rows) ? rows : [rows]).map((p) => ({ commandLine: p.c, startedMs: Number(p.t), pid: Number(p.p) }));
  } catch { return null; }
}

/** True when a process with this id exists (the same test the daily gates use for their own lock). */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

/** Reads the two gate locks from disk for gateLockReason. A lock that is missing or unreadable is simply not held. */
function readGateLocks(root) {
  let dailyLock = null, gateLockMtimeMs = null;
  try { dailyLock = JSON.parse(readFileSync(path.join(root, "logs", "daily-gates", "run.lock"), "utf8")); } catch { /* not held */ }
  try {
    // --git-common-dir is relative in the primary checkout and absolute in a linked worktree: resolve, never join.
    const common = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", windowsHide: true });
    if (common.status === 0) gateLockMtimeMs = statSync(path.resolve(root, common.stdout.trim(), "self-heal-gate.lock")).mtimeMs;
  } catch { /* not held */ }
  return { dailyLock, gateLockMtimeMs };
}

/**
 * Reads the Jira worker's rebuild lock of this checkout for workerDeployLockReason. A lock that is missing, unreadable
 * or not JSON is simply not held (null). Only reads: the lock is the worker's, and nothing here writes or removes it.
 */
export function readWorkerDeployLock(root) {
  try { return JSON.parse(readFileSync(path.join(root, ...WORKER_DEPLOY_LOCK.split("/")), "utf8")); } catch { return null; }
}

/** Size of Docker Desktop's virtual disk file in bytes, or 0 when there is none (DOCKER_RECLAIM_DISK_FILE names a moved one). */
function diskFileBytes(env) {
  const file = env.DOCKER_RECLAIM_DISK_FILE || (env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Docker", "wsl", "disk", "docker_data.vhdx") : "");
  try { return file && existsSync(file) ? statSync(file).size : 0; } catch { return 0; }
}

/** True when a run should replace last.json: a skipped run measured nothing, so it must not wipe the last real figures. */
export const writesLastJson = (result) => result?.status !== "skipped";

/**
 * Writes last.json and appends the run's line to reclaim.log (trimmed to MAX_LOG_LINES). A logging failure never fails the run.
 * A skipped run (Docker down, another reclaim working, a build in flight) only adds its log line: it measured nothing, and the loops read how much
 * room Docker has left from last.json, so overwriting it with an empty result would blind their space guard.
 */
function record(root, result) {
  const dir = path.join(root, "logs", "docker-reclaim");
  const line = `${result.startedAt} ${summaryLine(result)}`;
  try {
    mkdirSync(dir, { recursive: true });
    if (writesLastJson(result)) writeFileSync(path.join(dir, "last.json"), `${JSON.stringify(result, null, 2)}\n`);
    const log = path.join(dir, "reclaim.log");
    appendFileSync(log, `${line}\n`);
    const text = readFileSync(log, "utf8");
    const trimmed = trimLog(text);
    if (trimmed !== text) writeFileSync(log, trimmed);
  } catch (e) { console.error(`docker-reclaim: could not write the log: ${e.message}`); }
  console.log(`docker-reclaim: ${line}`);
}

/**
 * Why the machine is too busy to prune right now (a gate holds its lock, the Jira worker holds its rebuild lock, or a
 * build or deploy is in flight), or "" when it is idle. Adds a note to `notes` when the process list could not be read,
 * so a weaker check is visible.
 */
function busyNow(notes) {
  const gate = gateLockReason({ ...readGateLocks(ROOT), nowMs: Date.now(), pidAlive });
  if (gate) return gate;
  const worker = workerDeployLockReason(readWorkerDeployLock(ROOT), Date.now(), pidAlive);
  if (worker) return worker;
  const processes = listProcesses();
  if (processes === null && process.platform === "win32") notes.push("the process list could not be read: only the gate locks and the grace period protected a build in flight");
  const busy = findBusyCommand(processes, Date.now());
  return busy ? `a build or deploy is in flight (${busy})` : "";
}

/**
 * Clears the old browser profile folders in every worker's /tmp and adds one note to the run. It is not a prune, so it runs even
 * while a build is in flight. A dry run only counts the folders. Returns nothing; a worker that cannot be reached is named in the note.
 */
function cleanWorkerTemp(notes, dryRun) {
  const list = docker(["ps", "--filter", `name=${WORKER_CONTAINER_FILTER}`, "--format", "{{.Names}}"], 60_000);
  const workers = list.ok ? list.output.split(/\r?\n/).filter(Boolean) : [];
  if (!workers.length) return;
  let folders = 0, unreachable = 0, inUse = 0;
  for (const name of workers) {
    const found = docker(["exec", name, ...workerTempCleanupArgs()], 5 * 60_000);
    const live = docker(["exec", name, ...WORKER_LIVE_ARGS], 5 * 60_000);
    if (!found.ok || !live.ok) { unreachable++; continue; }
    const paths = removableWorkerTempPaths(found.output, live.output);
    inUse += found.output.split(/\r?\n/).filter(Boolean).length - paths.length;
    for (let i = 0; i < paths.length && !dryRun; i += 40) {
      // Each path was checked against the allowed pattern above; rm gets them as separate arguments, after --.
      if (!docker(["exec", name, "rm", "-rf", "--", ...paths.slice(i, i + 40)], 5 * 60_000).ok) { unreachable++; break; }
    }
    folders += paths.length;
  }
  notes.push(`worker temp: ${dryRun ? "would remove" : "removed"} ${folders} browser profile folder(s) older than ${WORKER_TEMP_MIN_AGE_MINUTES} min in ${workers.length - unreachable} of ${workers.length} workers${inUse > 0 ? `; ${inUse} still in use by a live browser, kept` : ""}`);
}

/**
 * Lists the containers that are not running as [{ project, restart }] (see parseStopped), with two docker commands that only read.
 * When docker cannot list them the result is empty and a note says so: the run then names no compose project, so it removes only
 * containers that belong to none.
 */
function listStopped(notes) {
  const list = docker(STOPPED_LIST_ARGS, 60_000);
  if (!list.ok) { notes.push("the stopped containers could not be listed: only those outside every compose project were considered"); return []; }
  const ids = list.output.split(/\r?\n/).map((id) => id.trim()).filter((id) => /^[0-9a-f]{12,64}$/.test(id));
  const rows = [];
  // inspect still prints the others when one container was removed meanwhile, so its exit code is not used.
  for (let i = 0; i < ids.length; i += 100) rows.push(...parseStopped(docker(["inspect", "--format", STOPPED_INSPECT_FORMAT, ...ids.slice(i, i + 100)], 60_000).output));
  return rows;
}

/**
 * One reclaim run: check Docker is up and nothing is building, run the prune plan, record the result.
 * Returns the process exit code: 0 for a run, a skip or a dry run; 1 when a prune command failed or docker is not
 * installed. Changes Docker's stored containers, images, networks and build cache; never a volume.
 */
function main() {
  const opts = parseArgs(process.argv.slice(2), process.env);
  // Used by compact-docker-disk.ps1 before it stops Docker: answers only, records nothing. The same check a run makes.
  if (opts.checkBusy) {
    const reason = busyNow([]);
    console.log(reason || "idle");
    return reason ? 3 : 0;
  }
  const result = { startedAt: new Date().toISOString(), status: "", reason: "", dryRun: opts.dryRun, minAge: opts.minAge, keepProjects: opts.keepProjects, steps: [], before: [], after: [], reclaimedBytes: 0, diskFileBytes: diskFileBytes(process.env), notes: [] };
  const finish = (status, reason = "") => { result.status = status; result.reason = reason; record(ROOT, result); return status === "failed" ? 1 : 0; };

  const up = docker(["version", "--format", "{{.Server.Version}}"], 60_000);
  if (up.notInstalled) return finish("failed", up.error);
  if (!up.ok) return finish("skipped", "Docker is not running");
  if (!opts.force && otherReclaimRunning(listProcesses(), process.pid, process.ppid)) return finish("skipped", "another docker reclaim is already running");

  cleanWorkerTemp(result.notes, opts.dryRun);

  const reason = opts.force ? "" : busyNow(result.notes);
  if (reason) return finish("skipped", reason);

  result.before = parseDf(docker(["system", "df", "--format", "{{json .}}"], 120_000).output);
  // Which projects have stopped containers decides the container commands. A protected stack that is down goes first in the notes,
  // where a reader of the log sees it.
  const stopped = opts.keepProjects.length ? listStopped(result.notes) : [];
  result.notes.unshift(...keptStackNotes(stopped, opts.keepProjects));
  const plan = prunePlan(opts.minAge, opts.keepProjects, stopped.map((c) => c.project));
  if (opts.dryRun) { result.plan = plan.map((step) => `docker ${step.args.join(" ")}`); return finish("dry-run"); }

  for (const step of plan) {
    let r = docker(step.args);
    if (!r.ok && /already running/i.test(r.error)) r = { ok: true, output: "", error: "" }; // someone else's prune is doing this step
    const bytes = r.ok ? reclaimedBytes(r.output) : 0;
    result.steps.push({ what: step.what, command: `docker ${step.args.join(" ")}`, ok: r.ok, bytes, error: r.error });
    result.reclaimedBytes += bytes;
  }
  result.after = parseDf(docker(["system", "df", "--format", "{{json .}}"], 120_000).output);
  result.diskFileBytes = diskFileBytes(process.env);
  return finish(result.steps.some((s) => !s.ok) ? "failed" : "reclaimed");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); } catch (e) {
    console.error(`docker-reclaim: ${e.message}`);
    process.exitCode = e instanceof ReclaimArgError ? 2 : 1;
  }
}
