// Business case 035 (docs/business-cases/035-best-execution-reporting.md): a best-execution
// compliance lead stages the slippage/approved-venue rules the case names as "Available", then
// tries to express the case's own "venue-concentration composite rule ... across the sample" as
// a Rule Bench/Rule Canvas condition.
//
// GENUINE CAPABILITY GAP (confirmed live against the deployed API, 2026-11-24, via
// POST /api/v1/rules/preview): the aggregate condition kind's function enum is exactly
// `count | sum | distinctCount` against a fixed numeric threshold
// (apps/api/src/modules/ruleEngine/kinds.ts:88-90, AGGREGATE_FUNCTIONS/AGGREGATE_OPERATORS).
// There is no ratio/percentage-of-group-total function anywhere in the engine (confirmed absent
// in apps/api/src/modules/ruleEngine/conditions.ts and detectionRules.ts). A genuine
// "venue-concentration drift" rule -- one venue's share of total order flow for the sample
// exceeding, say, 40% -- cannot be expressed as one rule: only a hardcoded absolute count/sum
// per venue (BUC35-CONC-WORKAROUND below) can be staged, which silently stops catching drift the
// moment total order-flow volume changes, because the threshold was never relative to the total.
// This is filed as IMP-BUC081 / a Jira enhancement (biz-capital-markets, prefix-buc) and the case
// text itself has been corrected (035-best-execution-reporting.md) to stop claiming genuine
// dynamic share logic is "Partially available" by GUI-thinness alone -- the computation itself is
// the gap, not just the canvas view.
//
// Pattern: sit/cases/30-api-round-trip.sit.ts's plain apiJson() calls (no Selenium needed --
// this is a condition-validation contract, not a GUI journey).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

test("BUC35 realistic path: the approved-venue allow-list rule the case names as Available previews and validates", async () => {
  const res = await apiJson<{ data?: { dsl: string; problems: unknown[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({
      condition: { kind: "compare", path: { xpath: "venueCode" }, operator: "in", values: ["XLON", "XNYS", "XPAR"] },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((res.body as any).data.problems.length, 0, JSON.stringify(res.body));
  assert.match((res.body as any).data.dsl, /venueCode in/, JSON.stringify(res.body));
});

test("BUC35-CONC-WORKAROUND realistic-but-approximate path: venue concentration can only be staged as a fixed absolute threshold (count per venue per window), not a true share-of-total", async () => {
  const res = await apiJson<{ data?: { dsl: string; problems: unknown[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({
      condition: {
        kind: "aggregate", function: "count", groupBy: [{ xpath: "venueCode" }],
        window: { type: "tumbling", length: "P1D" }, includeCurrent: true, operator: "gte", threshold: 40,
      },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(
    (res.body as any).data.dsl, /count\(events\) per venueCode/,
    "the only available venue-concentration proxy is a fixed count per venue per window, not a percentage of total order flow"
  );
});

test("BUC35-EDGE a negative aggregate threshold (boundary) is rejected, not silently clamped to zero", async () => {
  const res = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({
      condition: {
        kind: "aggregate", function: "sum", groupBy: [{ xpath: "venueCode" }], measure: { xpath: "orderSize" },
        window: { type: "tumbling", length: "P1D" }, includeCurrent: true, operator: "gte", threshold: -5,
      },
    }),
  });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.match(JSON.stringify(res.body), /threshold must be a number, 0 or more/i, JSON.stringify(res.body));
});

test("BUC35-ADVERSARIAL a venue-concentration 'share of total' / ratio function is not accepted -- the gap this case files (IMP-BUC081) stays reproducible until the engine grows one", async () => {
  const res = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({
      condition: {
        kind: "aggregate", function: "ratio", groupBy: [{ xpath: "venueCode" }],
        window: { type: "tumbling", length: "P1D" }, includeCurrent: true, operator: "gte", threshold: 0.4,
      },
    }),
  });
  assert.equal(res.status, 400, `expected the unsupported "ratio" aggregate function to be rejected (this is a known gap, IMP-BUC081) -- got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.match(
    JSON.stringify(res.body), /aggregate\.function must be count, sum, distinctCount/i,
    "if this message changes, confirm whether a ratio/percent-of-total aggregate function has shipped -- if so, IMP-BUC081 is resolved and this test (and the case text correction) should be revisited"
  );
});
