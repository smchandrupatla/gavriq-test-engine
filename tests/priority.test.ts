// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Execution priority (apps/api/src/priority.ts, docs/EXECUTION-PRIORITY.md): skipped and not-run cases first, then failing, then passing cases
// run again toward 10 runs, then improvement work. The claim route and the three loops that queue work must carry it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIRST_IN_TIER_SQL, PRIORITY_TIER_SQL, TIER_LABEL, tierOf } from "../apps/api/src/priority.ts";

const src = (p: string) => readFileSync(p, "utf8");

test("work that names no tier counts as tier 0, like a run somebody asked for by hand", () => {
  assert.equal(tierOf(undefined), 0);
  assert.equal(tierOf({}), 0);
  assert.equal(tierOf({ priority_tier: "x" }), 0);
  assert.equal(tierOf({ priority_tier: 9 }), 0, "an unknown tier is not allowed to jump or sink the queue");
  assert.equal(tierOf({ priority_tier: 1 }), 1);
  assert.equal(tierOf({ priority_tier: "2" }), 2);
  assert.equal(tierOf({ priority_tier: 3 }), 3);
  assert.deepEqual(Object.values(TIER_LABEL), ["not run or skipped", "failing", "passing, run again toward 10 runs", "improving passing cases"]);
});

test("the SQL tier is the same answer as the code, read from the execution's metadata", () => {
  const sql = PRIORITY_TIER_SQL("q");
  assert.match(sql, /q\.metadata->>'priority_tier' IN \('1','2','3'\)/);
  assert.match(sql, /ELSE 0 END/);
});

test("the claim takes the lowest tier first, before the suite spread and the queue order", () => {
  const claim = src("apps/api/src/routes/executions.ts");
  assert.match(claim, /ORDER BY \$\{PRIORITY_TIER_SQL\('q'\)\}, \$\{FIRST_IN_TIER_SQL\('q'\)\}, COALESCE\(a\.n, 0\), q\.created_at/);
  // Audit finding 12: only the head of each line (tier, environment, suite) is filtered, and running work is counted once.
  assert.match(claim, /PARTITION BY \$\{PRIORITY_TIER_SQL\('h'\)\}, \$\{FIRST_IN_TIER_SQL\('h'\)\}, h\.environment_id, h\.test_suite_id\s+ORDER BY h\.created_at\) AS rn[\s\S]{0,120}WHERE rn <= 300/);
  assert.match(claim, /GROUP BY environment_id, test_suite_id/);
  assert.doesNotMatch(claim, /SELECT count\(\*\) FROM executions active/, "no count per queued row");
  assert.match(claim, /import \{ FIRST_IN_TIER_SQL, PRIORITY_TIER_SQL \} from '\.\.\/priority\.js'/);
});

test("inside a tier the fix loop's runs are taken first (owner decision 2026-12-23)", () => {
  const sql = FIRST_IN_TIER_SQL("q");
  assert.match(sql, /q\.trigger_source IN \('fix-case-loop','auto-fix-loop'\) THEN 0 ELSE 1 END/);
});

test("the fix loop is tier 1, the quality loop and its filler tier 3 (its stability mode tier 2), and the sweep names a tier per chunk", () => {
  assert.match(src("scripts/fix-case-loop.mjs"), /metadata: \{ priority_tier: 1, auto_fix:/);
  const q = src("scripts/quality-loop.mjs");
  assert.equal((q.match(/priority_tier: 3/g) || []).length, 1, "the filler");
  assert.match(q, /priority_tier: STABILITY \? 2 : 3/, "rewrite validation: tier 3 for a quality rewrite, tier 2 for the stability step (steadying flaky cases is part of reaching 10 runs)");
  const s = src("scripts/regression-sweep.mjs");
  assert.match(s, /metadata: \{ priority_tier: tier \}/);
  assert.match(s, /CLASS_TIER = \{ failing: 1, skipped: 0, never: 0, passing: 2 \}/, "failing is tier 1, not run or skipped is tier 0, a passing case still short of the target is tier 2");
  assert.match(s, /todo\.filter\(\(c\) => c\.cls === kind\)/, "a chunk never mixes kinds (so never mixes tiers)");
  assert.match(s, /p\.test_case_id is null or p\.latest_any = 'skipped' or p\.latest is distinct from 'passed' or p\.p10 < \$\{TARGET\}/, "never run, skipped, failing and passing-below-target cases are picked; a case whose last 10 runs all passed is not");
  assert.match(s, /order by case cls when 'failing' then 0 when 'skipped' then 1 when 'never' then 2 else 3 end, passes/, "owner order 2026-12-23: failing, skipped, never run, then the fewest passes first");
});
