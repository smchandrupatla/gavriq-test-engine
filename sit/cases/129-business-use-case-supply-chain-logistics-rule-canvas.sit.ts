// Supply Chain & Logistics business cases (docs/business-cases/074-, 075-, 076-, 097-*.md):
// a customs/freight/trade-finance compliance officer tries to author each case's own composite
// rule — duty-deferral eligibility (074), cross-document consistency (075), vessel-schedule
// route-implausibility (076), FTZ origin/embargo/documentation gates (097) — on the Rule
// Canvas screen the cases all name.
//
// Finding confirmed both by code read (apps/api/src/modules/ruleCanvas.ts:69-81 DEFAULT_PALETTE,
// apps/web/public/rule-canvas/{index.html,canvas.js}) and by a live run against the deployed
// stack on 2026-11-25 (business-domain-supply-chain-logistics cycle): the Canvas screen's
// drag-and-drop field palette is hardcoded to four ISO 20022 payment fields (instdAmt, cdtrCtry,
// dbtrNm, cdtrNm) and offers no free-text field input, so none of these four cases' own fields
// (hsCode, withdrawalType, bondedPeriodDays, originCountry, destinationCountry,
// valueAddedPercentage, transshipmentDocStatus, bolNumber, vesselImo, portOfLoading,
// portOfDischarge, etaDate, etdDate, declaredWeightKg, actualWeightKg, invoiceValue,
// countryOfOrigin) can be dragged onto the board. The underlying POST
// /api/v1/rules/canvas/{compile,simulate} API is field-agnostic — a caller who builds the
// request JSON directly, bypassing the screen, can use any field name. See
// improvements/new/IMP-BUC090 (case 074), IMP-BUC091 (case 075), IMP-BUC092 (case 076),
// IMP-BUC033 (case 097) for the full write-up each case's own gap.
//
// This file also carries the shared evidence-pack-stub regression already named in those specs
// (same root cause as IMP-BUC015/017/019, confirmed still live 2026-11-25): a suite's evidence
// pack always reports every case's result as the literal "stored" with all totals at 0,
// regardless of what actually happened — kept red on purpose, the same discipline
// 109-business-use-case-supply-chain-edi-order-to-cash.sit.ts's BUC10-1 already uses.
//
// Scope, per each case's own "What Sand Bench does not do here": every message here is
// synthetic; the API channel is the API Desk/Testhub simulator, never a live customs,
// carrier or bank system; Sand Bench proves the rule's own behaviour, it does not make a real
// customs-release, cargo-release or trade-finance decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { uniqueName } from "../lib/selenium/flow.mjs";

type PaletteItem = { kind: string; field?: string; conditionKind?: string; label?: string };

const DOMAIN_FIELDS = [
  "hsCode", "withdrawalType", "bondedPeriodDays", "physicalStockQty", "ledgerStockQty",
  "originCountry", "destinationCountry", "valueAddedPercentage", "transshipmentDocStatus",
  "bolNumber", "vesselImo", "portOfLoading", "portOfDischarge", "etaDate", "etdDate",
  "declaredWeightKg", "actualWeightKg", "invoiceValue", "countryOfOrigin",
];

test("BUC074/075/076/097-1 (realistic) Rule Canvas's own palette offers none of these four cases' business fields — only four fixed ISO 20022 payment fields", async () => {
  const res = await apiJson<{ data: PaletteItem[]; kinds: string[] }>("/api/v1/rules/canvas/palette");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const fieldChips = res.body.data.filter((item) => item.kind === "field").map((item) => item.field);
  assert.deepEqual(fieldChips.sort(), ["cdtrCtry", "cdtrNm", "dbtrNm", "instdAmt"].sort(),
    "the palette's field chips must be exactly the four hardcoded ISO 20022 payment fields today — a change here means the gap this case corrects has started closing");
  for (const domainField of DOMAIN_FIELDS) {
    assert.ok(!fieldChips.includes(domainField), `the palette unexpectedly offers "${domainField}" — recheck IMP-BUC090/031/032/033, the gap may be closed`);
  }
});

test("BUC097-2 (realistic, power-user workaround) the Canvas compile/simulate API itself accepts a case-specific field directly, bypassing the broken palette", async () => {
  const name = uniqueName("SitFtz");
  const body = {
    schema: "garviq.rule.canvas.v1", name, category: "sanctions", severity: "high",
    nodes: [
      { id: "in", kind: "input" },
      { id: "c1", kind: "condition", conditionKind: "field_equals", field: "transshipmentDocStatus", value: "INCOMPLETE" },
      { id: "out", kind: "outcome" },
    ],
    edges: [{ from: "in", to: "c1" }, { from: "c1", to: "out" }],
  };
  const compiled = await apiJson("/api/v1/rules/canvas/compile", { method: "POST", body: JSON.stringify(body) });
  assert.equal(compiled.status, 200, `the raw API should accept a free-form field name even though the GUI screen cannot offer it: ${JSON.stringify(compiled.body)}`);
  const fired = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST", body: JSON.stringify({ ...body, payload: { transshipmentDocStatus: "INCOMPLETE" } }),
  });
  assert.equal(fired.body.data.simulation.fired, true, "an incomplete transshipment doc status must fire the gate");
  const clean = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST", body: JSON.stringify({ ...body, payload: { transshipmentDocStatus: "COMPLETE" } }),
  });
  assert.equal(clean.body.data.simulation.fired, false, "a complete transshipment doc status must not fire the gate");
});

test("BUC075-3 (adversarial) a 'cross-document' condition never silently joins another message — it only ever sees the one payload it was simulated against", async () => {
  // Case 075's cross-document consistency rule assumes hsCode on the packing list is compared
  // against hsCode on the invoice and the bill of lading -- three different documents. Prove
  // the engine does not fabricate, cache, or otherwise silently supply a value for a field that
  // simply is not present on the one payload handed to /simulate -- the dangerous failure mode
  // would be a false "fired: true/false" that looks like real cross-document checking.
  const name = uniqueName("SitFreight");
  const body = {
    schema: "garviq.rule.canvas.v1", name, category: "fraud", severity: "high",
    nodes: [
      { id: "in", kind: "input" },
      { id: "c1", kind: "condition", conditionKind: "field_equals", field: "hsCode", value: "8703.23" },
      { id: "out", kind: "outcome" },
    ],
    edges: [{ from: "in", to: "c1" }, { from: "c1", to: "out" }],
  };
  // The packing list's own hsCode is present and matches -- fires.
  const packingListOnly = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST", body: JSON.stringify({ ...body, payload: { hsCode: "8703.23" } }),
  });
  assert.equal(packingListOnly.body.data.simulation.fired, true);
  // A payload shaped like the *invoice* document (no hsCode field at all, because in this case's
  // own scheme the invoice carries invoiceValue, not hsCode) must not fire -- there is no join
  // reaching back to find the packing list's hsCode behind the scenes.
  const invoiceShaped = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST", body: JSON.stringify({ ...body, payload: { invoiceValue: 50000, shipmentReferenceId: "SHP-1" } }),
  });
  assert.equal(invoiceShaped.body.data.simulation.fired, false, "a missing field must not silently resolve from a different, unposted document");
});

test("BUC076-4 (edge) the engine has no date-duration or external-schedule lookup leaf — amount_gte only ever compares a field to a literal, never etaDate minus etdDate", async () => {
  const name = uniqueName("SitBol");
  // amount_gte's "value" is always Number(cond.value) in ruleCanvas.ts's leafFromNode -- feeding
  // it a second field name instead of a number is the edge case a vessel-schedule rule would
  // need (compare a computed transit time against a schedule-derived threshold). Confirm it is
  // coerced to NaN, not resolved as a cross-field reference, so a rule author cannot accidentally
  // believe this composes a date-arithmetic comparison.
  const body = {
    schema: "garviq.rule.canvas.v1", name, category: "fraud", severity: "high",
    nodes: [
      { id: "in", kind: "input" },
      { id: "c1", kind: "condition", conditionKind: "amount_gte", field: "etaDate", value: "etdDate" },
      { id: "out", kind: "outcome" },
    ],
    edges: [{ from: "in", to: "c1" }, { from: "c1", to: "out" }],
  };
  const compiled = await apiJson<{ data: { condition: { value: number | null }; explanation: string } }>("/api/v1/rules/canvas/compile", { method: "POST", body: JSON.stringify(body) });
  assert.equal(compiled.status, 200, JSON.stringify(compiled.body));
  // Number(cond.value) turns the field-name string into NaN; a JSON response serializes NaN as
  // null (confirmed live, 2026-11-25: condition.value comes back null, and the engine's own
  // human-readable explanation says "Fire when etaDate is greater than or equal to NaN.") --
  // either reading proves the same thing: this is not a disguised field-vs-field comparison.
  assert.equal(compiled.body.data.condition.value, null, "amount_gte's 'value' must coerce a field-name string to NaN (serialized as null), not resolve it as another field");
  assert.match(compiled.body.data.explanation, /NaN/, "the compiled rule's own explanation names the NaN it will always compare against");
});

test("BUC074/075/076/097-5 (shared, confirmed defect, kept red on purpose) a suite's evidence pack always reports every case as 'stored' with zero totals, regardless of outcome", async () => {
  const root = uniqueName("SitEvid");
  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} case`, status: "active" }) });
  assert.equal(testCase.status, 200, JSON.stringify(testCase.body));
  const suite = await apiJson<{ id: string; name: string }>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} suite`, caseIds: [testCase.body.id] }) });
  assert.equal(suite.status, 200, JSON.stringify(suite.body));
  const evidence = await apiJson<{ cases: Array<{ id: string; result: string }>; totals: { passed: number; failed: number; excluded: number; detected: number } }>(`/api/v1/test-suites/${suite.body.id}/evidence`);
  assert.equal(evidence.status, 200);
  const row = evidence.body.cases.find((c) => c.id === testCase.body.id);
  assert.ok(row, "the new case must appear in the evidence pack");
  // FINDING: same root cause as IMP-BUC015/017/019/030/031/032/033 -- registerTestSuites.ts
  // hardcodes result to "stored" for every case, so the pack can never show which seeded
  // physical-vs-ledger mismatch, cross-document inconsistency, implausible voyage or
  // below-threshold re-export actually fired. Kept red on purpose rather than silently skipped.
  assert.notEqual(row!.result, "stored", "the evidence pack must report a real pass/fail/detected outcome, not the hardcoded stub 'stored' (confirmed defect — see IMP-BUC090-033)");
  const anyNonZero = evidence.body.totals.passed + evidence.body.totals.failed + evidence.body.totals.excluded + evidence.body.totals.detected > 0;
  assert.ok(anyNonZero, "the evidence pack's totals must reflect something real once a suite has at least one case (confirmed defect — see IMP-BUC090-033)");
});
