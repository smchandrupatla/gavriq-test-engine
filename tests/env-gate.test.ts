import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gateFailure, readWakeUp, wakeAndCheck } from "../apps/worker/src/env-gate.ts";

// The test engine and its workers always run in the local Docker; the hosted Sand Bench on Render is only a
// target. Render sleeps when idle, so a run on it starts with: health check, wake up, health check — 3 attempts,
// 30 seconds apart — and is stopped with a labelled reason if an application never comes up.

const cfg = readWakeUp({
  config: {
    wake_up: {
      targets: [
        { name: "Web", url: "https://web.example/" },
        { name: "API", url: "https://api.example/health" },
        { name: "Assist", url: "https://assist.example/" },
      ],
    },
  },
})!;

const reply = (status: number, headers: Record<string, string> = {}) =>
  ({ status, headers: new Headers(headers), body: null }) as unknown as Response;

test("an environment with no wake_up has no gate; the defaults are 3 attempts, 30 seconds apart", () => {
  assert.equal(readWakeUp({ config: {} }), null);
  assert.equal(readWakeUp(null), null);
  assert.equal(readWakeUp({ config: { wake_up: { targets: [] } } }), null);
  assert.equal(cfg.attempts, 3);
  assert.equal(cfg.gap_seconds, 30);
  assert.equal(cfg.targets.length, 3);
});

test("all healthy on the first check: no wake-up, no waiting", async () => {
  const sleeps: number[] = [];
  const out = await wakeAndCheck(cfg, { fetch: async () => reply(200), sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(out.ok, true);
  assert.equal(out.attempts.length, 1);
  assert.deepEqual(sleeps, []);
  assert.match(out.remarks.join("\n"), /no wake-up needed/);
});

test("a sleeping application is woken and checked again; a redirect counts as up", async () => {
  const calls: Record<string, number> = {};
  const fetcher = async (url: string | URL | Request) => {
    const u = String(url);
    calls[u] = (calls[u] || 0) + 1;
    if (u.includes("api.example")) return calls[u]! <= 1 ? reply(503, { "x-render-routing": "dynamic-pending" }) : reply(200);
    if (u.includes("assist.example")) return reply(302);
    return reply(200);
  };
  const out = await wakeAndCheck(cfg, { fetch: fetcher as typeof fetch, sleep: async () => {} });
  assert.equal(out.ok, true);
  assert.equal(out.attempts.length, 1, "woken within the first attempt");
  assert.equal(calls["https://api.example/health"], 3, "before, wake-up, after");
  assert.equal(calls["https://web.example/"], 2, "a healthy application is checked before and after, not woken");
  assert.match(out.remarks.join("\n"), /health check before waking up/);
  assert.match(out.remarks.join("\n"), /health check after waking up/);
});

test("still down after 3 attempts: waits 30 s between them, then stops with a labelled reason", async () => {
  const sleeps: number[] = [];
  const fetcher = async (url: string | URL | Request) =>
    String(url).includes("api.example") ? reply(503, { "x-render-routing": "suspend-by-user" }) : reply(200);
  const out = await wakeAndCheck(cfg, { fetch: fetcher as typeof fetch, sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(out.ok, false);
  assert.equal(out.attempts.length, 3);
  assert.deepEqual(sleeps, [30000, 30000], "a gap between attempts, none after the last");

  const f = gateFailure("Sand Bench · Render (hosted)", cfg, out);
  assert.match(f.message, /Reason: Web, API|Reason: API did not become healthy/);
  assert.match(f.message, /3 attempt/);
  const text = f.remarks.join("\n");
  assert.match(text, /^Reason for failure:/);
  assert.match(text, /Application: API \(https:\/\/api\.example\/health\)/);
  assert.match(text, /suspended in the Render dashboard/);
  assert.match(text, /Likely cause and fix: .*Resume/);
  assert.match(text, /How to debug:/);
  assert.doesNotMatch(text, /Application: Web/, "healthy applications are not blamed");
});

test("a name that does not resolve and a silent instance are told apart", async () => {
  const dns = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND", hostname: "api.example" } });
  const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  const fetcher = async (url: string | URL | Request) => {
    if (String(url).includes("api.example")) throw dns;
    if (String(url).includes("assist.example")) throw timeout;
    return reply(200);
  };
  const out = await wakeAndCheck({ ...cfg, attempts: 1 }, { fetch: fetcher as typeof fetch, sleep: async () => {} });
  assert.equal(out.ok, false);
  const text = gateFailure("Render", { ...cfg, attempts: 1 }, out).remarks.join("\n");
  assert.match(text, /does not resolve \(ENOTFOUND\)/);
  assert.match(text, /no answer within 90 seconds/);
});

test("the worker runs the gate before any case, and the Render environment carries it", () => {
  const worker = readFileSync("apps/worker/src/worker.ts", "utf8");
  assert.ok(worker.indexOf("wakeAndCheck(") > worker.indexOf("evidencePreflight(API"), "after the evidence check");
  assert.ok(worker.indexOf("wakeAndCheck(") < worker.indexOf("run: for (const caseId of caseIds)"), "before the first case");
  const seed = readFileSync("apps/api/src/seed-realistic-catalog.ts", "utf8");
  assert.match(seed, /upsertEnvironment\('sand-bench-render'/);
  assert.match(seed, /RENDER_WAKE_UP/);
});

test("the engine is not deployed to Render: no blueprint, workers only in the local Docker", () => {
  assert.equal(existsSync("render.yaml"), false);
  const compose = readFileSync("compose.yaml", "utf8");
  assert.match(compose, /WORKER_HTTP_MIN_INTERVAL_MS/);
});
