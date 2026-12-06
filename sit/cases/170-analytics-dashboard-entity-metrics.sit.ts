import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// Analytics dashboard (spec 2026-12-02, UC-ANL-dashboard-kpi-cards): the entity-health API behind
// the dashboard tiles, the trend context on the KPI GET, and the filtered CSV export. Read-only:
// nothing here creates data, so there is nothing to clean up.

type Tile = { id: string; total: number; breakdown: Record<string, number>; actions: Array<{ id: string; kind: string; confirm?: boolean }> };

const KPIS = "/api/v1/analytics/dashboard-kpis";

test("ANL-DASH1 entity-metrics requires a session", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/analytics/entity-metrics`, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 401);
});

test("ANL-DASH2 entity-metrics returns tenant-scoped tiles with real numbers and no delete action", async () => {
  const res = await apiJson<{ data: { tiles: Tile[]; omitted: string[] }; meta: { tenantId: string } }>("/api/v1/analytics/entity-metrics");
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.data.tiles) && res.body.data.tiles.length > 0, "an administrator sees at least one tile");
  assert.ok(res.body.meta.tenantId, "the tenant comes from the session");
  for (const tile of res.body.data.tiles) {
    assert.equal(typeof tile.id, "string");
    assert.ok(Number.isFinite(tile.total) && tile.total >= 0, `${tile.id} total is a count`);
    for (const v of Object.values(tile.breakdown)) assert.ok(Number.isFinite(v), `${tile.id} breakdown is numeric`);
    for (const action of tile.actions) {
      assert.ok(!/delete/i.test(action.id), "the dashboard never offers a delete");
      if (action.kind === "post") assert.equal(action.confirm, true, "a state-changing action is confirmed");
    }
  }
});

test("ANL-DASH3 entity-metrics refuses another tenant's id", async () => {
  const res = await apiJson("/api/v1/analytics/entity-metrics?tenantId=tnt_not_mine_" + Math.random().toString(16).slice(2, 8));
  assert.equal(res.status, 403);
});

test("ANL-DASH4 the KPI GET with compare=previous adds a 14-day sparkline and a status, and without it the shape is unchanged", async () => {
  const plain = await apiJson<{ data: Record<string, unknown> }>(KPIS);
  assert.equal(plain.status, 200);
  assert.equal("trend" in plain.body.data, false);
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 86400000);
  const withTrend = await apiJson<{ data: { trend: { sparkline: unknown[]; status: string; delta: unknown } } }>(
    `${KPIS}?compare=previous&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`
  );
  assert.equal(withTrend.status, 200);
  assert.equal(withTrend.body.data.trend.sparkline.length, 14);
  assert.ok(["good", "warn", "bad", "none"].includes(withTrend.body.data.trend.status));
});

test("ANL-DASH5 CSV export honours the suite filter (an unknown suite exports the header row only)", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/analytics/export.csv?suiteId=no_such_suite_${Math.random().toString(16).slice(2, 8)}`, {
    headers: { authorization: `Bearer ${await (await import("../lib/client.ts")).authToken()}` },
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, 200);
  const csv = (await res.text()).trim().split("\n");
  assert.equal(csv.length, 1, "header only, no rows for a suite that has none");
});
