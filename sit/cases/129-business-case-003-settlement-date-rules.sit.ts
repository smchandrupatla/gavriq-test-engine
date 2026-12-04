// Business case 003 (docs/business-cases/003-capital-markets-securities-settlement.md):
// a settlement-operations lead preparing for the EU/UK T+1 move (11 October 2027) authors the
// case's settlement-date-validation and matching-break rules in Rule Bench and checks, through
// the same pure-compute preview API the Rule wizard calls (POST /api/v1/rules/preview), which
// of those checks the rule language can actually express today.
//
// Variations, per the business-domain agent charter:
//   realistic  -- SttlmDt before TradDt (field-to-field date ordering) and a quantity matching
//                 break (SttlmQty != CtrPtyQty) both compile to the rule the author meant.
//   edge       -- a per-securities-account business-day window is accepted (weekday-only calendar).
//   adversarial-- a named market calendar (XNYS) and a compare carrying both value and otherPath
//                 are rejected with 422, never silently coerced; an unauthenticated preview is 401.
//   known gap  -- a T+1 "settlement date more than one business day after trade date" check:
//                 the `offset` key is silently dropped today, so the saved rule fires on every
//                 trade-date-plus-one settlement. Recorded as todo against IMP-BUC121 -- never
//                 weakened into a passing assertion.
// All data is synthetic; no rule is persisted (preview writes nothing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

type Preview = { data?: { condition: Record<string, unknown>; explanation: string; feel: string }; error?: { code: string; message: string } };
const ref = (xpath: string) => ({ xpath });
const preview = (condition: unknown) =>
  apiJson<Preview>("/api/v1/rules/preview", { method: "POST", body: JSON.stringify({ category: "settlement", severity: "high", condition }) });

test("BUC-003 settlement-date-validation: settlement date before trade date compiles field-to-field", async () => {
  const res = await preview({ kind: "compare", path: ref("/SttlmDt"), operator: "lt", otherPath: ref("/TradDt") });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data!.feel, "SttlmDt < TradDt");
  assert.deepEqual((res.body.data!.condition.otherPath as { xpath: string }).xpath, "/TradDt");
});

test("BUC-003 matching-break-detection: quantity mismatch between instruction and counterparty compiles", async () => {
  const res = await preview({ kind: "compare", path: ref("/SttlmQty"), operator: "ne", otherPath: ref("/CtrPtyQty") });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data!.feel, "SttlmQty != CtrPtyQty");
});

test("BUC-003 edge: per-account business-day window is accepted (weekday-only calendar)", async () => {
  const res = await preview({
    kind: "aggregate", function: "count", operator: "gt", threshold: 1, includeCurrent: true,
    groupBy: [ref("/SctiesAcct")], window: { type: "calendar", length: "P1D", calendar: "businessDay" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.body.data!.explanation, /business days/);
});

test("BUC-003 adversarial: a named market holiday calendar is rejected, not silently treated as weekdays", async () => {
  const res = await preview({
    kind: "aggregate", function: "count", operator: "gt", threshold: 1, includeCurrent: true,
    groupBy: [ref("/SctiesAcct")], window: { type: "calendar", length: "P1D", calendar: "XNYS" },
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.match(res.body.error!.message, /calendar must be/);
});

test("BUC-003 adversarial: a compare with both a literal settlement date and otherPath is rejected", async () => {
  const res = await preview({ kind: "compare", path: ref("/SttlmDt"), operator: "lt", otherPath: ref("/TradDt"), value: "2026-11-24" });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.match(res.body.error!.message, /value or an otherPath, not both/);
});

test("BUC-003 adversarial: rule preview without a session is refused", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/rules/preview`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ condition: { kind: "compare", path: ref("/SttlmDt"), operator: "lt", otherPath: ref("/TradDt") } }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  assert.equal(res.status, 401);
});

test("BUC-003 settlement rule can be saved under a settlement category", { todo: "IMP-BUC133" }, async () => {
  const res = await apiJson<{ data?: { id: string }; id?: string; error?: { message: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `settlement-date-validation-v2 sit-${Date.now()}`, category: "settlement", severity: "high",
      condition: { kind: "compare", path: ref("/SttlmDt"), operator: "lt", otherPath: ref("/TradDt") },
    }),
  });
  const id = res.body.data?.id ?? res.body.id;
  if (id) await apiJson(`/api/v1/rules/${id}`, { method: "DELETE" });
  assert.ok(res.status === 200 || res.status === 201, `settlement category refused: ${res.status} ${JSON.stringify(res.body)}`);
});

test("BUC-003 T+1 settlement-cycle check: a business-day offset is honoured or rejected, never silently dropped", { todo: "IMP-BUC121" }, async () => {
  const res = await preview({ kind: "compare", path: ref("/SttlmDt"), operator: "gt", otherPath: ref("/TradDt"), offset: "P1D" });
  if (res.status === 422) return; // rejected loudly: acceptable interim behaviour
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok("offset" in res.body.data!.condition, `offset was dropped: compiled to "${res.body.data!.feel}", which fires on every T+1 settlement`);
});
