import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

// Test Coverage Guardian trend metrics (IMP-TCG022), live: the append-only metric rows are ingested idempotently with a
// scoped key, read back as the time series the trend chart draws, never carry a number for a metric that was not measured,
// and every metric route checks its own tcg scope. The Trends tab and the cycle report are served by the same page as the
// heatmap. Everything the case creates is removed or archived at the end (the metric rows themselves are append-only and
// stay, attached to an archived repository named for this run).

const BASE = "/api/v1/test-coverage";
const suffix = Math.random().toString(16).slice(2, 8);
const SHA = "0123456789abcdef0123456789abcdef01234567";

async function call(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any, etag: res.headers.get("etag") };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit tcg metrics ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

const row = (over: Record<string, unknown> = {}) => ({ name: "mutation_score", component: "module:a.ts", value: 80, target: 70, state: "met", sha: SHA, measuredAt: "2026-11-10T00:00:00Z", detail: {}, ...over });

test("TCG-MET1 metrics are ingested once, read back as a series, and a not-measured metric never carries a number", async () => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  let repoId = "";
  try {
    const repo = await call(key.secret, "POST", `${BASE}/repos`, { name: `sit-metrics-${suffix}` });
    assert.equal(repo.status, 201);
    repoId = repo.body.id;
    const metrics = [
      row({ value: 60, state: "below", measuredAt: "2026-11-08T00:00:00Z" }),
      row(),
      row({ name: "branch_coverage", component: null, value: null, target: null, state: "not-measured", detail: { reason: "sit probe" } }),
    ];
    assert.deepEqual((await call(key.secret, "POST", `${BASE}/metrics`, { repoId, metrics })).body, { received: 3, stored: 3 });
    assert.deepEqual((await call(key.secret, "POST", `${BASE}/metrics`, { repoId, metrics })).body, { received: 3, stored: 0 }, "a retried chunk stores nothing new");

    for (const [why, bad] of [["a percentage above 100", row({ value: 101 })], ["a number on a not-measured row", row({ state: "not-measured" })], ["a missing commit", row({ sha: "" })], ["an unknown metric", row({ name: "vibes" })]] as const) {
      assert.equal((await call(key.secret, "POST", `${BASE}/metrics`, { repoId, metrics: [bad] })).status, 422, why);
    }

    const series = await call(key.secret, "GET", `${BASE}/metrics/series?repoId=${repoId}&name=mutation_score`);
    assert.equal(series.status, 200);
    assert.deepEqual(series.body.series.map((s: any) => [s.component, s.points.map((p: any) => p.value)]), [["module:a.ts", [60, 80]]], "oldest point first");
    const notMeasured = await call(key.secret, "GET", `${BASE}/metrics?repoId=${repoId}&name=branch_coverage`);
    assert.equal(notMeasured.body.data[0].value, null);
    assert.equal(notMeasured.body.data[0].state, "not-measured");

    for (const url of [`${BASE}/metrics?repoId=${repoId}&repoId=x`, `${BASE}/metrics?name=vibes`, `${BASE}/metrics?limit=0`, `${BASE}/metrics/series?repoId=${repoId}`]) {
      assert.equal((await call(key.secret, "GET", url)).status, 422, url);
    }
    assert.equal((await call(key.secret, "POST", `${BASE}/metrics`, { repoId: "nope", metrics })).status, 404);
  } finally {
    if (repoId) {
      const current = await call(key.secret, "GET", `${BASE}/repos/${repoId}`);
      await call(key.secret, "POST", `${BASE}/repos/${repoId}/archive`, undefined, { "if-match": current.etag ?? "" });
    }
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
});

test("TCG-MET2 every metric route refuses anonymous calls and keys without the route's own tcg scope", async () => {
  const routes: Array<[string, string, "tcg:read" | "tcg:write"]> = [
    ["POST", `${BASE}/metrics`, "tcg:write"], ["GET", `${BASE}/metrics`, "tcg:read"], ["GET", `${BASE}/metrics/series?repoId=x&name=flaky_tests`, "tcg:read"],
  ];
  const readOnly = await makeKey(["tcg:read"]);
  const writeOnly = await makeKey(["tcg:write"]);
  const unrelated = await makeKey(["catalogue:read"]);
  try {
    for (const [method, path, needs] of routes) {
      const body = method === "GET" ? undefined : {};
      assert.equal((await call(null, method, path, body)).status, 401, `${method} ${path} anonymous`);
      assert.equal((await call(unrelated.secret, method, path, body)).status, 403, `${method} ${path} with an unrelated scope`);
      const wrong = needs === "tcg:read" ? writeOnly : readOnly;
      assert.equal((await call(wrong.secret, method, path, body)).status, 403, `${method} ${path} with only the other tcg scope`);
    }
  } finally {
    for (const k of [readOnly, writeOnly, unrelated]) await apiJson(`/api/v1/api-keys/${k.id}`, { method: "DELETE" });
  }
});

test("TCG-MET3 the Trends tab and the cycle report are served, and their read API answers an administrator", async () => {
  const html = await (await screenFetch(`${ENV.webBase}/test-coverage.html`, { signal: AbortSignal.timeout(15000) })).text();
  for (const id of ["tc-tab-trends", "tc-panel-trends", "tc-trend-chart", "tc-trend-toggle", "tc-trend-table", "tc-tab-report", "tc-panel-report", "tc-rep-cycle", "tc-rep-tech"]) assert.ok(html.includes(`id="${id}"`), id);
  const list = await apiJson<{ data: unknown[]; total: number }>("/api/v1/test-coverage/metrics?limit=5");
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.data));
  for (const path of ["/api/v1/test-coverage/metrics", "/api/v1/test-coverage/metrics/series?repoId=x&name=flaky_tests"]) {
    const anon = await fetch(`${ENV.apiBase}${path}`, { signal: AbortSignal.timeout(15000) });
    assert.equal(anon.status, 401, `${path} without a session`);
  }
});
