// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Keeps the local Sand Bench stack the workers test running. Sand Bench's nightly gates stop that stack (about 01:41 UTC) and leave
// it stopped; since the Docker reclaim keeps the stopped containers and their images (DEFAULT_KEEP_PROJECTS in docker-reclaim.mjs),
// starting it again needs no rebuild. One pass, started every 30 minutes by a Windows scheduled task (deploy/sandbench-local/README.md):
//
//   node scripts/ops/sandbench-keepalive.mjs
//
// 1. Does nothing while a gate, a build, a deploy or the Jira worker's rebuild is in flight: it asks this checkout's and Sand Bench's
//    docker-reclaim.mjs --check-busy (exit 3 = busy), because the gates stop the stack on purpose while they run.
// 2. Lists the containers of the compose project sand-bench-enterprise and finds the services in SERVICES that are not running.
// 3. Starts them with the README's compose command, adding --build only for services whose image is missing, then runs the README's
//    migrate step.
// 4. Appends one line to logs/sandbench-keepalive.log when it started something or failed; a pass with nothing to do writes nothing.
// It never runs `down`, never names another compose project and never prints a setting's value.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { trimLog } from "./docker-reclaim.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The owner's Sand Bench checkout (its .env and state) and the clean worktree the stack is built from (README "Build from a clean copy"). */
const SBE = path.resolve(ROOT, "..", "sand-bench-enterprise");
const SBE_STACK = path.resolve(ROOT, "..", "sbe-local-stack");
export const PROJECT = "sand-bench-enterprise";
/**
 * The services kept running: the ones the workers and the engine use. The README's `up` command also names swaggerportal,
 * agentmonitor and sit-console; they are not kept alive, so a pass never builds a tool nobody started.
 */
export const SERVICES = ["db", "api", "web", "app-assist-db", "app-assist", "dbviewer", "testhub"];
/** Container states that need no start: a restarting container is Docker's own business, and `up` would not change it. */
const UP_STATES = new Set(["running", "restarting", "paused"]);

/** Parses `docker compose ps -a --format json`: one JSON object per line, or one JSON array (older compose). Returns [{ service, state }]. */
export function parseComposePs(output) {
  const text = String(output ?? "").trim();
  if (!text) return [];
  let rows;
  try { rows = text.startsWith("[") ? JSON.parse(text) : text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)); }
  catch { throw new Error("docker compose ps printed something that is not JSON"); }
  return rows.map((r) => ({ service: String(r.Service ?? ""), state: String(r.State ?? "").toLowerCase() }));
}

/**
 * What one pass must do. services: the names to keep running; containers: parseComposePs rows; config: { [service]: { image, build } }
 * (build true when the service has a build section); imagePresent(name): whether that image exists. Returns { start, build }:
 * every service with no container in an UP_STATES state, and of those the ones whose image is missing and that can be built.
 * A missing image with no build section is not built here: `up` pulls it, or another service's build in the same pass makes it.
 */
export function planKeepalive(services, containers, config, imagePresent) {
  const up = new Set((containers ?? []).filter((c) => UP_STATES.has(c.state)).map((c) => c.service));
  const start = services.filter((s) => !up.has(s));
  const build = start.filter((s) => config[s]?.build && !imagePresent(imageOf(config, s)));
  return { start, build };
}

/** The image a service runs: its `image:`, or the name compose gives a service that only has a build section. */
export const imageOf = (config, service) => config[service]?.image || `${PROJECT}-${service}`;

/** Reads `docker compose config --format json` into { [service]: { image, build } }. The rest of it (settings' values) is dropped. */
export function parseComposeConfig(output) {
  const services = JSON.parse(String(output ?? "")).services ?? {};
  return Object.fromEntries(Object.entries(services).map(([name, s]) => [name, { image: s.image ?? "", build: Boolean(s.build) }]));
}

// ---- everything below talks to the machine ----

function run(cmd, args, { env = process.env, timeoutMs = 10 * 60_000 } = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  return { ok: !r.error && r.status === 0, status: r.status, stdout: r.stdout ?? "", error: r.error ? r.error.message : (output.split(/\r?\n/).pop() || `exit ${r.status}`) };
}

/** Why a pass must wait, or "". Either checkout's busy check saying busy (exit 3) or failing to answer counts. */
function busyReason() {
  for (const script of [path.join(ROOT, "scripts", "ops", "docker-reclaim.mjs"), path.join(SBE, "scripts", "ops", "docker-reclaim.mjs")]) {
    if (!existsSync(script)) continue;
    const r = run(process.execPath, [script, "--check-busy"], { timeoutMs: 3 * 60_000 });
    if (r.status === 3) return r.stdout.trim() || "busy";
    if (!r.ok) return `the busy check of ${script} failed: ${r.error}`;
  }
  return "";
}

/** The README's compose command, with absolute paths. The environment is this checkout's .env on top of the process's, as `set -a; . ./.env` does. */
function composeEnv() {
  let dotenv = {};
  try { dotenv = parseEnv(readFileSync(path.join(ROOT, ".env"), "utf8")); } catch { /* no .env: Sand Bench's own ports */ }
  return { ...process.env, ...dotenv, SBE_HOST_STATE_DIR: SBE };
}
const COMPOSE = ["compose", "-p", PROJECT, "--project-directory", SBE_STACK, "--env-file", path.join(SBE, ".env"),
  "-f", path.join(SBE_STACK, "docker-compose.yml"), "-f", path.join(ROOT, "deploy", "sandbench-local", "compose.ports.yaml")];

function log(line) {
  const file = path.join(ROOT, "logs", "sandbench-keepalive.log");
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
    const text = readFileSync(file, "utf8");
    const trimmed = trimLog(text);
    if (trimmed !== text) writeFileSync(file, trimmed);
  } catch (e) { console.error(`sandbench-keepalive: could not write the log: ${e.message}`); }
  console.log(`sandbench-keepalive: ${line}`);
}

function main() {
  if (!run("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 60_000 }).ok) return 0; // Docker is down: nothing to keep alive
  const busy = busyReason();
  if (busy) { console.log(`sandbench-keepalive: waiting, ${busy}`); return 0; }

  const env = composeEnv();
  // stdout only (run keeps stderr out of it): a line that is not JSON throws, so unreadable output never reads as "nothing is running".
  const ps = run("docker", [...COMPOSE, "--profile", "standalone-tools", "ps", "-a", "--format", "json"], { env, timeoutMs: 2 * 60_000 });
  if (!ps.ok) { log(`FAILED: could not list the stack: ${ps.error}`); return 1; }
  const cfg = run("docker", [...COMPOSE, "--profile", "standalone-tools", "config", "--format", "json"], { env, timeoutMs: 2 * 60_000 });
  if (!cfg.ok) { log(`FAILED: could not read the compose file: ${cfg.error}`); return 1; }
  const config = parseComposeConfig(cfg.stdout);
  const plan = planKeepalive(SERVICES, parseComposePs(ps.stdout), config,
    (image) => run("docker", ["image", "inspect", "--format", "{{.Id}}", image], { timeoutMs: 60_000 }).ok);
  if (!plan.start.length) return 0;

  const rest = plan.start.filter((s) => !plan.build.includes(s));
  const steps = [
    ...(plan.build.length ? [["build and start", ["--profile", "standalone-tools", "up", "-d", "--build", ...plan.build], 90 * 60_000]] : []),
    ...(rest.length ? [["start", ["--profile", "standalone-tools", "up", "-d", ...rest], 20 * 60_000]] : []),
    ["migrate", ["exec", "-T", "api", "npx", "tsx", "apps/api/src/db/migrate.ts"], 10 * 60_000],
  ];
  for (const [what, args, timeoutMs] of steps) {
    const r = run("docker", [...COMPOSE, ...args], { env, timeoutMs });
    if (!r.ok) { log(`FAILED at ${what} (${plan.start.join(", ")} not running${plan.build.length ? `; built ${plan.build.join(", ")}` : ""}): ${r.error}`); return 1; }
  }
  log(`started ${plan.start.join(", ")}${plan.build.length ? ` (built ${plan.build.join(", ")}: image missing)` : ""}; migrations run`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); } catch (e) { log(`FAILED: ${e.message}`); process.exitCode = 1; }
}
