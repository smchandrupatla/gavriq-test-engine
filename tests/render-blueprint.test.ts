import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// KAN-2370: the Render Blueprint must point the SIT console at the Sand Bench deployment it tests.
// Without the SIT_*_BASE settings the console keeps its Docker-hostname defaults (api:8787, web:80, ...),
// every target probe fails and no run can reach the application.
const blueprint = readFileSync(path.join(process.cwd(), "render.yaml"), "utf8");

const value = (key: string): string | undefined =>
  blueprint.match(new RegExp(`- key: ${key}\\s*\\n\\s+value: "?([^"\\n]+)"?`))?.[1];

test("the SIT console targets the Sand Bench deployment on Render, not Docker hostnames", () => {
  assert.equal(value("SIT_API_BASE"), "https://sandbench-api.onrender.com");
  assert.equal(value("SIT_WEB_BASE"), "https://sandbench-web.onrender.com");
  assert.equal(value("SIT_DBVIEWER_BASE"), "https://sandbench-dbviewer.onrender.com");
  assert.equal(value("SIT_TESTHUB_BASE"), "https://sandbench-testhub.onrender.com");
  assert.equal(value("SIT_APP_ASSIST_BASE"), "https://sandbench-app-assist.onrender.com");
});

test("the SIT requests get a budget that covers a sleeping free instance waking up (KAN-2383)", () => {
  const ms = Number(value("SIT_REQUEST_TIMEOUT_MS"));
  assert.ok(ms >= 15000 && ms <= 120000, `SIT_REQUEST_TIMEOUT_MS=${ms}`);
});

test("the engine runs in the same region as the shared Postgres, so its internal DATABASE_URL works", () => {
  // The Sand Bench Blueprint puts sandbench-db in Singapore; an internal URL is only reachable in-region.
  assert.match(blueprint, /region:\s*singapore/);
  assert.doesNotMatch(blueprint, /region:\s*oregon/);
});

test("the Blueprint keeps the existing engine settings and no secret value in git", () => {
  assert.equal(value("PG_SCHEMA"), "test_engine");
  assert.equal(value("TARGET_BASE_URL"), "https://sandbench-web.onrender.com");
  // DATABASE_URL is supplied in the Render dashboard (sync: false), never written into the file.
  assert.match(blueprint, /- key: DATABASE_URL\s*\n\s+sync: false/);
});
