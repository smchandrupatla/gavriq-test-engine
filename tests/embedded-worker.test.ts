import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { browsersOff, fileNeedsBrowser, runSit, runSitGroup } from "../apps/worker/src/runners/sit.ts";

// KAN-2388: on Render's free plan there is no background worker, so the portal said "No live worker (no heartbeat in the last
// 90s)" and runs waited forever. The API container now runs the worker as a child (ENGINE_EMBEDDED_WORKER=1) without browsers
// (WORKER_BROWSERS=off) so a browser case is skipped with a reason instead of taking the 512 MB container down.

test("browsersOff reads WORKER_BROWSERS case-insensitively and defaults to browsers on", () => {
  assert.equal(browsersOff({}), false);
  assert.equal(browsersOff({ WORKER_BROWSERS: "off" }), true);
  assert.equal(browsersOff({ WORKER_BROWSERS: "OFF" }), true);
  assert.equal(browsersOff({ WORKER_BROWSERS: "on" }), false);
});

test("fileNeedsBrowser spots WebDriver, Playwright and Chromium users and leaves API cases alone", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "te-browser-"));
  const write = (name: string, body: string) => { const f = path.join(dir, name); writeFileSync(f, body); return f; };
  assert.equal(fileNeedsBrowser(write("a.sit.ts", `import { x } from "../lib/selenium/webdriver.mjs";`)), true);
  assert.equal(fileNeedsBrowser(write("b.sit.ts", `import { chromium } from "playwright";`)), true);
  assert.equal(fileNeedsBrowser(write("c.sit.ts", `import { apiJson } from "../lib/client.ts"; test("x", async () => { await apiJson("/api/v1/rules"); });`)), false);
  assert.equal(fileNeedsBrowser(path.join(dir, "missing.sit.ts")), false);
});

test("with browsers off a SIT file that drives one is skipped with a reason, not run", async () => {
  const before = process.env.WORKER_BROWSERS;
  process.env.WORKER_BROWSERS = "off";
  try {
    const single = await runSit({ script: "sit/cases/101-business-use-case-card-payments-fraud-rule-engineering.sit.ts" });
    assert.equal(single.status, "skipped");
    assert.equal(single.classification, "environment_problem");
    assert.match(single.message, /WORKER_BROWSERS=off/);
    const group = await runSitGroup({ file: "sit/cases/101-business-use-case-card-payments-fraud-rule-engineering.sit.ts", tests: [{ id: "a" }, { id: "b" }] });
    assert.equal(group.get("a")?.status, "skipped");
    assert.equal(group.get("b")?.status, "skipped");
  } finally {
    if (before === undefined) delete process.env.WORKER_BROWSERS; else process.env.WORKER_BROWSERS = before;
  }
});

test("the Render blueprint turns the embedded worker on, without browsers", () => {
  const blueprint = readFileSync("render.yaml", "utf8");
  assert.match(blueprint, /key: ENGINE_EMBEDDED_WORKER\s+value: "1"/);
  assert.match(blueprint, /key: WORKER_BROWSERS\s+value: "off"/);
});

test("the container entrypoint starts the worker as a child only when asked, talking to the API over loopback", () => {
  const entry = readFileSync("scripts/consolidated-entrypoint.mjs", "utf8");
  assert.match(entry, /process\.env\.ENGINE_EMBEDDED_WORKER === '1'/);
  assert.match(entry, /startChild\('worker'[\s\S]*TEST_ENGINE_API: `http:\/\/127\.0\.0\.1:\$\{API_INTERNAL_PORT\}`/);
  assert.match(entry, /WORKER_BROWSERS: process\.env\.WORKER_BROWSERS \|\| 'off'/);
});

test("HTTP pacing is off by default and clamped; only a Cloudflare challenge page counts as an edge challenge (KAN-2390)", async () => {
  const { httpPacing, isEdgeChallenge } = await import("../apps/worker/src/runners/http.ts");
  assert.deepEqual(httpPacing({}), { minIntervalMs: 0, challengeRetries: 0 });
  assert.deepEqual(httpPacing({ WORKER_HTTP_MIN_INTERVAL_MS: "300", WORKER_HTTP_CHALLENGE_RETRIES: "6" }), { minIntervalMs: 300, challengeRetries: 6 });
  assert.deepEqual(httpPacing({ WORKER_HTTP_MIN_INTERVAL_MS: "999999", WORKER_HTTP_CHALLENGE_RETRIES: "99" }), { minIntervalMs: 5000, challengeRetries: 6 });
  assert.equal(isEdgeChallenge(429, "<title>Just a moment...</title>"), true);
  assert.equal(isEdgeChallenge(429, '{"error":{"code":"rate_limited"}}'), false, "the product's own 429 is a real answer");
  assert.equal(isEdgeChallenge(200, "Just a moment"), false);
});

test("the Render blueprint paces the worker's HTTP steps", () => {
  const blueprint = readFileSync("render.yaml", "utf8");
  assert.match(blueprint, /key: WORKER_HTTP_MIN_INTERVAL_MS\s+value: "300"/);
  assert.match(blueprint, /key: WORKER_HTTP_CHALLENGE_RETRIES\s+value: "6"/);
});
