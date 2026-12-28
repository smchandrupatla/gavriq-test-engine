// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The capacity governor (apps/api/src/capacity.ts): which weight class a case belongs to, whether an execution of a given weight may start
// now, and how the budget moves. Decisions only; the claim route is checked for wiring at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AGED_AFTER_MS, AGED_OVERSHOOT, MIN_RESULTS, SHRINK_COOLDOWN_MS, WEIGHT, admits, caseWeightSql, classifyCase, defaultConfig, executionWeight, executionWeightSql, nextBudget, weightClassOf,
  type CapacityConfig, type Signals,
} from "../apps/api/src/capacity.ts";

const cfg: CapacityConfig = { ...defaultConfig({}), enabled: true, min: 8, max: 120, start: 36 };
const calm: Signals = { loadPerCore: 3, cpu: 0.7, timeoutShare: 0, results: 100, used: 36 };

test("a case is light when it needs no browser, medium when it drives one, heavy when it drives one for long", () => {
  assert.equal(classifyCase({ method: "http" }), "light");
  assert.equal(classifyCase({ method: "performance" }), "light");
  assert.equal(classifyCase({ method: "playwright" }), "medium");
  assert.equal(classifyCase({ method: "selenium" }), "heavy");
  assert.equal(classifyCase({ method: "playwright", estimatedDuration: "5-15m" }), "heavy", "a long browser case holds a core for minutes");
  assert.equal(classifyCase({ method: "http", estimatedDuration: "15-60m" }), "medium", "a long API case is not free either");
  assert.equal(classifyCase({ method: "playwright", estimatedDuration: "1-5m" }), "medium");
  assert.equal(classifyCase({ method: null }), "medium", "a case nobody has classified is treated as one that drives a browser");
  assert.equal(classifyCase({ method: "SELENIUM" }), "heavy");
});

test("an execution weighs the rounded average of its cases and never less than 1", () => {
  assert.equal(executionWeight([]), 1);
  assert.equal(executionWeight(["light", "light", "light"]), 1);
  assert.equal(executionWeight(["medium", "medium"]), 3);
  assert.equal(executionWeight(["heavy"]), 6);
  assert.equal(executionWeight(["light", "heavy"]), 4, "(1 + 6) / 2 = 3.5 rounds up");
  assert.equal(weightClassOf(1), "light"); assert.equal(weightClassOf(2), "light");
  assert.equal(weightClassOf(3), "medium"); assert.equal(weightClassOf(4), "medium");
  assert.equal(weightClassOf(5), "heavy"); assert.equal(weightClassOf(6), "heavy");
  for (const c of ["light", "medium", "heavy"] as const) assert.equal(weightClassOf(WEIGHT[c]), c, "a class's own weight lands back in the class");
});

test("the SQL weight is written from the same table as the code and covers every branch", () => {
  const sql = caseWeightSql("tc");
  assert.match(sql, /tc\.execution_method = 'selenium' THEN 6/);
  assert.match(sql, /tc\.execution_method = 'playwright' THEN CASE WHEN tc\.estimated_duration IN \('5-15m','15-60m','60m\+'\) THEN 6 ELSE 3 END/);
  assert.match(sql, /tc\.execution_method IN \('http','performance'\) THEN CASE WHEN tc\.estimated_duration IN \('5-15m','15-60m','60m\+'\) THEN 3 ELSE 1 END/);
  assert.match(sql, /ELSE 3 END\)$/, "anything else counts as medium");
  const exec = executionWeightSql("e");
  assert.match(exec, /\(e\.metadata->>'weight'\)::int/, "the weight stamped at start wins");
  assert.match(exec, /e\.test_case_ids/);
  assert.match(exec, /GREATEST\(1,/);
});

test("work starts when it fits in the budget, and an idle machine never holds anything back", () => {
  const base = { enabled: true, budget: 36 };
  assert.equal(admits({ ...base, used: 30, weight: 6 }), true, "exactly fills the budget");
  assert.equal(admits({ ...base, used: 31, weight: 6 }), false, "heavy work waits");
  assert.equal(admits({ ...base, used: 31, weight: 1 }), true, "light work still starts in the gap");
  assert.equal(admits({ ...base, used: 0, weight: 100 }), true, "nothing running: always start something");
  assert.equal(admits({ enabled: false, budget: 36, used: 500, weight: 6 }), true, "governor off: no limit");
});

test("heavy work that has waited a long time may go a little over budget, but only a little", () => {
  const base = { enabled: true, budget: 36, weight: 6 };
  assert.equal(admits({ ...base, used: 33, waitedMs: AGED_AFTER_MS - 1 }), false);
  assert.equal(admits({ ...base, used: 33, waitedMs: AGED_AFTER_MS }), true, "39 is within 36 x 1.25 = 45");
  assert.equal(admits({ ...base, used: 40, waitedMs: AGED_AFTER_MS }), false, "46 is over 45");
  assert.equal(AGED_OVERSHOOT, 1.25);
});

test("the budget shrinks at once on an overloaded machine or on timeouts while it is busy, and grows only while full with room to spare", () => {
  assert.deepEqual(nextBudget(36, { ...calm, loadPerCore: 13 }, cfg), { budget: 25, reason: "machine overloaded (load 13.0 per core)" });
  const crowded = nextBudget(36, { ...calm, cpu: 0.95, timeoutShare: 0.2 }, cfg);
  assert.equal(crowded.budget, 29); assert.match(crowded.reason, /20% of recent results timed out while the processors were 95% busy/);
  assert.equal(nextBudget(36, { ...calm }, cfg).budget, 38, "full, processors 70% busy: +2");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.4 }, cfg).budget, 40, "processors mostly idle: grow by a tenth");
  assert.equal(nextBudget(36, { ...calm, used: 10 }, cfg).budget, 36, "a budget nobody fills tells nothing about whether it is high enough");
  assert.equal(nextBudget(12, { ...calm, used: 9, blocked: true }, cfg).budget, 14, "queued work that does not fit means the budget is what holds it back, even below 80% used");
  assert.equal(nextBudget(12, { ...calm, used: 9, blocked: false }, cfg).budget, 12, "nothing waiting that does not fit: hold");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.95, timeoutShare: 0.4, sinceShrinkMs: 60_000 }, cfg).budget, 36, "one bad spell is not answered again while the old timeouts still count");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.95, timeoutShare: 0.4, sinceShrinkMs: SHRINK_COOLDOWN_MS }, cfg).budget, 29, "after the pause it shrinks again if it is still bad");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.9 }, cfg).budget, 36, "processors nearly full: hold");
  assert.equal(nextBudget(36, { ...calm, loadPerCore: 9 }, cfg).budget, 36, "load above the growth limit: hold");
});

test("timeouts on a quiet machine are not blamed on crowding", () => {
  // Slow or broken cases time out whatever the load; shrinking for them would starve the machine and fix nothing.
  const quiet = nextBudget(36, { ...calm, cpu: 0.5, timeoutShare: 0.4 }, cfg);
  assert.ok(quiet.budget >= 36, `budget ${quiet.budget} must not shrink`);
});

test("without a processor reading, the load stands in for it", () => {
  assert.equal(nextBudget(36, { ...calm, cpu: null }, cfg).budget, 38);
  assert.equal(nextBudget(36, { ...calm, cpu: null, loadPerCore: 9, timeoutShare: 0.3 }, cfg).budget, 29, "busy by load: timeouts count");
});

test("timeouts are believed only with enough results behind them", () => {
  const busy = { ...calm, cpu: 0.95, timeoutShare: 0.5 };
  assert.equal(nextBudget(36, { ...busy, results: MIN_RESULTS - 1 }, cfg).budget, 36, "5 of 10 timing out is too few results to act on");
  assert.equal(nextBudget(36, { ...busy, results: MIN_RESULTS }, cfg).budget, 29);
});

test("the budget stays between its minimum and maximum", () => {
  assert.equal(nextBudget(9, { ...calm, loadPerCore: 20 }, cfg).budget, 8);
  assert.equal(nextBudget(8, { ...calm, loadPerCore: 20 }, cfg).budget, 8);
  assert.equal(nextBudget(119, { ...calm, used: 119 }, cfg).budget, 120);
  assert.equal(nextBudget(119, { ...calm, cpu: 0.2, used: 119 }, cfg).budget, 120, "a big step stops at the maximum");
  assert.equal(nextBudget(120, { ...calm, used: 120 }, cfg).budget, 120);
});

test("the governor is on by default only on the dedicated local stack, and CAPACITY_GOVERNOR overrides either way", () => {
  assert.equal(defaultConfig({}).enabled, false);
  assert.equal(defaultConfig({ GPW_DEDICATED_LOCAL: "1" }).enabled, true);
  assert.equal(defaultConfig({ GPW_DEDICATED_LOCAL: "1", CAPACITY_GOVERNOR: "0" }).enabled, false);
  assert.equal(defaultConfig({ CAPACITY_GOVERNOR: "1" }).enabled, true);
  assert.equal(defaultConfig({ CAPACITY_START: "20", CAPACITY_MAX: "50" }).start, 20);
  assert.equal(defaultConfig({ CAPACITY_SOFT_RUN_CAP: "0" }).softRunCap, false);
  assert.equal(defaultConfig({}).softRunCap, true);
});

test("the claim decides against the weight already running, one claim at a time, before it leases an identity", () => {
  const src = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(src, /pg_try_advisory_xact_lock\(hashtext\('capacity'\)\)/, "a claim that finds another deciding steps aside instead of queueing on the lock");
  // Audit: with the governor off, two claims took run:<group> and claim:<environment> locks candidate after candidate and could deadlock.
  assert.match(src, /const \{ rows: got \} = await client\.query\("SELECT pg_try_advisory_xact_lock\(hashtext\('capacity'\)\) AS ok"\);\s+if \(!got\[0\]\?\.ok\) return null;\s+if \(cap\.enabled\) \{/, "the claim lock is taken whether or not the governor is on, before any other");
  assert.match(src, /capUsed >= cap\.budget\) \{[\s\S]{0,300}created_at < now\(\)/, "when full, only a long-waiting execution justifies building the shortlist");
  assert.match(src, /admits\(\{ enabled: true, budget: cap\.budget, used: capUsed, weight/);
  assert.match(src, /refusals\.record\('capacity'\)/);
  assert.match(src, /NOT \$2::boolean\s+OR COALESCE\(\(q\.metadata->>'weight'\)::int, 1\) <= \$3::int/, "the shortlist leaves out executions that cannot fit, so they are not fetched and refused one by one");
  const gate = src.indexOf("admits({ enabled: true"), lease = src.indexOf("const admitted = await admitExecution(");
  assert.ok(gate > 0 && lease > gate, "the capacity check comes before admitExecution takes a lane");
  assert.match(src, /admitExecution\(client, candidate, workerId, cap\.enabled && cap\.softRunCap\)/);
  assert.match(src, /&& !softRunCap && Number\.isFinite\(workerCap\)/, "a run's worker limit is soft under the governor");
  assert.match(src, /'weight', \$6::int, 'weight_class', \$7::text/, "the weight is stamped on the execution when it starts");
  const run = src.slice(src.indexOf("if (runGroup && execution.metadata?.fan_out)"), src.indexOf("const plan = execution.metadata?.sla_plan"));
  assert.match(run, /run_worker_cap/, "same-case fan-out stays one worker each, governed or not");
});

test("the engine starts the governor's loop and serves its state", () => {
  assert.match(readFileSync("apps/api/src/server.ts", "utf8"), /startCapacityLoop\(query/);
  const w = readFileSync("apps/api/src/routes/workers.ts", "utf8");
  assert.match(w, /'\/api\/v1\/capacity'/);
  assert.match(w, /capacity,? \}/, "the allocation answer carries the capacity");
});
