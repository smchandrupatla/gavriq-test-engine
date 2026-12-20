// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The Overview's health charts (apps/api/src/overview-insights.ts): the arithmetic behind each chart, and that the page asks for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bucketPassHistory, groupFailureReasons, groupSkipped, skipKindOf, summariseUsage } from "../apps/api/src/overview-insights.ts";

test("pass history counts the passes among each case's last 10 runs, and the running total from 10 down", () => {
  const rows = [
    { passes: 10, runs: 10, latest_passed: true }, { passes: 10, runs: 10, latest_passed: true },
    { passes: 9, runs: 10, latest_passed: true },   // flaky: one failure, latest passed
    { passes: 3, runs: 3, latest_passed: true },    // young case: every run passed, only 3 runs so far
    { passes: 0, runs: 4, latest_passed: false },
    { passes: 0, runs: 0 },                          // never ran: not counted among the cases that ran
  ];
  const h = bucketPassHistory(rows, 8);
  assert.equal(h.ran, 5); assert.equal(h.never_run, 3);
  assert.deepEqual(h.buckets.map((b) => b.passes), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.equal(h.buckets[0]!.cases, 2); assert.equal(h.buckets[0]!.share, 0.4);
  assert.equal(h.buckets[1]!.at_least_share, 0.6, "10 or 9 passes: 3 of 5");
  assert.equal(h.buckets[10]!.at_least_share, 1, "0 or more is every case that ran");
  assert.equal(h.fewer_than_10_runs, 2);
  assert.equal(h.every_run_passed, 3, "10/10, 10/10 and 3/3");
  assert.equal(h.flaky, 1, "9 of 10 with the latest passing");
});

test("pass history of an empty catalogue is all zeros, not a division by zero", () => {
  const h = bucketPassHistory([], 0);
  assert.equal(h.ran, 0); assert.ok(h.buckets.every((b) => b.cases === 0 && b.share === 0 && b.at_least_share === 0));
});

test("failure reasons group by cause in plain words, biggest first, keep the commonest messages, and fold the tail into Other", () => {
  const rows = [
    { cls: "timeout", msg: "sign in: timeout #ms exceeded", n: 90 }, { cls: "timeout", msg: "heading is visible: timeout", n: 40 },
    { cls: "assertion_failure", msg: "expected status # got #", n: 30 },
    { cls: null, msg: "", n: 5 }, { cls: "weird_new_value", msg: "x", n: 2 },
  ];
  const g = groupFailureReasons(rows);
  assert.equal(g.failing, 167);
  assert.equal(g.reasons[0]!.key, "timeout"); assert.equal(g.reasons[0]!.cases, 130);
  assert.equal(g.reasons[0]!.label, "Took too long");
  assert.deepEqual(g.reasons[0]!.examples.map((e) => e.cases), [90, 40]);
  assert.equal(g.reasons.find((r) => r.key === "unknown")!.cases, 7, "no classification, or one we do not know, is Not classified yet");
  const many = groupFailureReasons(Array.from({ length: 10 }, (_, i) => ({ cls: ["timeout", "assertion_failure", "script_problem", "network_failure", "target_unreachable", "infrastructure_failure", "environment_problem", "authentication_problem", "test_data_problem", "application_defect"][i]!, msg: "m", n: 10 - i })), 7);
  assert.equal(many.reasons.length, 8); assert.equal(many.reasons[7]!.key, "other"); assert.equal(many.reasons[7]!.cases, 3 + 2 + 1);
  assert.ok(Math.abs(many.reasons.reduce((n, r) => n + r.share, 0) - 1) < 1e-9, "the shares add up to the whole");
});

test("a skipped case is grouped by what it waits for, and an old result with no reason says so", () => {
  const kind = (m: string) => skipKindOf(m).key;
  assert.equal(kind("Skipped: The chromium browser is not installed on this worker"), "no_browser");
  assert.equal(kind("Skipped: No agent model is configured on this worker (E2E_MODEL_BASE_URL is not set)"), "no_model");
  assert.equal(kind("ISO-USER2 — skipped: ISO user is not seeded on this stack: run npm run iso:seed-user"), "seed");
  assert.equal(kind("x — skipped: db viewer is not deployed or not reachable"), "service");
  assert.equal(kind("x — skipped: the SIT operator cannot sign in on this stack (401)"), "signin");
  assert.equal(kind("x — skipped: known defect: Generate always answers an error"), "known_defect");
  assert.equal(kind("x — skipped: http://api is plain HTTP: browsers ignore HSTS there"), "https");
  assert.equal(kind("TR25 Active runs lists only runs that are still in progress"), "unrecorded", "only the test name: the reason was not kept");
  assert.equal(kind("x — skipped: something nobody described"), "other");
  const g = groupSkipped([{ key: "A", message: "a" }, { key: "B", message: "b" }, { key: "C", message: "Skipped: The chromium browser is not installed on this worker" }]);
  assert.equal(g.total, 3); assert.equal(g.groups[0]!.key, "unrecorded"); assert.equal(g.groups[0]!.cases, 2); assert.deepEqual(g.groups[0]!.examples, ["A", "B"]);
});

test("worker usage is the share of worker time that had work on it, never above the fleet", () => {
  const at = (h: number, m: number) => new Date(Date.UTC(2026, 11, 20, h, m)).toISOString();
  const u = summariseUsage([
    { at: at(0, 0), secs: 1800, busy_secs: 1800 * 20, results: 100, passed: 90 },   // 20 of 40 workers busy the whole half hour
    { at: at(0, 30), secs: 1800, busy_secs: 0, results: 0, passed: 0 },              // nobody
    { at: at(1, 0), secs: 900, busy_secs: 900 * 60, results: 10, passed: 5 },        // more than the fleet is capped at the fleet
  ], 40);
  assert.equal(u.buckets[0]!.utilisation, 0.5); assert.equal(u.buckets[0]!.busy_avg, 20);
  assert.equal(u.buckets[1]!.utilisation, 0);
  assert.equal(u.buckets[2]!.utilisation, 1, "capped");
  assert.equal(u.peak!.at, at(1, 0));
  assert.equal(u.quiet_hours, 0.5, "one half hour under 10%");
  // (20*1800 + 0 + 40*900) / (1800+1800+900) / 40
  assert.ok(Math.abs(u.avg_utilisation - (20 * 1800 + 40 * 900) / 4500 / 40) < 1e-9);
  assert.equal(summariseUsage([], 40).avg_utilisation, 0);
});

test("the Overview asks for the insights and draws the four charts above the run list", () => {
  const app = readFileSync("apps/api/public/catalog/app.js", "utf8");
  assert.match(app, /\/api\/v1\/ui\/overview-insights/);
  for (const id of ["ov-pass-history", "ov-fail-reasons", "ov-worker-usage", "ov-skipped"]) assert.match(app, new RegExp(id));
  assert.match(readFileSync("apps/api/src/routes/ui.ts", "utf8"), /app\.get\('\/api\/v1\/ui\/overview-insights'/);
});
