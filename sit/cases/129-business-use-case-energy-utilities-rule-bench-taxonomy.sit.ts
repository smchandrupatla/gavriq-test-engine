// Business case 11 (docs/business-cases/011-energy-utilities-smart-meter-scada.md) plus the
// shared Rule Bench taxonomy that cases 64-67 (carbon credit, REC, oil & gas settlement, ETRM
// risk) all depend on: a smart-meter data-quality engineer authors a meter-telemetry scheme
// (Message Designer's "Create Schema" API) and stages an anomaly-detection rule against it in
// Rule Bench. Written by the business-domain-energy-utilities agent, cycle 2026-11-24, after
// walking this workflow live against the deployed stack. API-level (no Selenium), matching the
// style of 30-api-round-trip.sit.ts, since both confirmed gaps are server-side validation
// defects reachable identically through the GUI's own calls.
//
// Confirmed findings this case asserts as real, named regressions (not weakened/skipped):
//   IMP-BUC113 -- POST /api/v1/message-types 500s (opaque "Internal error") instead of 400 when
//   familyCode names a family that is not one of the four seeded rows (pain/pacs/camt/custom).
//   An energy & utilities buyer naming an "energy-utilities" family to group its five schemes
//   (meter telemetry, carbon credits, RECs, oil & gas cargo, ETRM positions) hits this directly.
//   IMP-BUC129 -- POST /api/v1/rules rejects every category outside {sanctions, fraud, aml}
//   (apps/api/src/modules/detectionRules.ts:19, mirrored client-side in
//   apps/web/public/js/rule-bench-create.js:25), so none of this case's five rule types (a
//   telemetry anomaly, a carbon double-counting check, a REC generation-mismatch check, a
//   cargo volume/quality breach, a position-limit/counterparty-exposure breach) can be labeled
//   accurately -- only case 65's "REC fraud" loosely fits "fraud"; the rest are mislabeled by
//   necessity, which misdescribes the control in a regulator/risk-committee evidence pack.
//
// Both gaps are kept as real, currently-failing assertions (the sit/cases/110-*.sit.ts
// "BUC11-SCHEMA-PERSIST" test is this suite's own precedent for that pattern) so this case goes
// green the moment either fix lands, with no further authoring needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type MessageTypeField = { id: string; label: string; type: string; required: boolean };
const METER_FIELDS: MessageTypeField[] = [
  { id: "meterId", label: "Meter ID", type: "string", required: true },
  { id: "readTimestamp", label: "Read Timestamp", type: "datetime", required: true },
  { id: "intervalKwh", label: "Interval kWh", type: "number", required: true },
  { id: "voltage", label: "Voltage", type: "number", required: true },
  { id: "deviceStatusCode", label: "Device Status Code", type: "string", required: true },
];

async function createMeterSchema(code: string, familyCode?: string) {
  return apiJson<Record<string, unknown>>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code, name: `Smart Meter Telemetry ${code}`, format: "custom",
      ...(familyCode ? { familyCode } : {}),
      fields: METER_FIELDS,
    }),
  });
}

// ---- realistic path: the achievable workflow today (family omitted, category "fraud") -------

test("BUC11-RB-1 (realistic): a meter-telemetry scheme registers under the default Custom family and an anomaly rule stages under the closest available category", async () => {
  const code = correlationId("sit.meter.telemetry");
  const schema = await createMeterSchema(code);
  assert.equal(schema.status, 200, `scheme creation must succeed with no familyCode (defaults to Custom): ${JSON.stringify(schema.body)}`);
  assert.equal((schema.body as { family_code?: string }).family_code, "custom");
  assert.equal(((schema.body as { fields?: unknown[] }).fields || []).length, 5, "all 5 meter-telemetry fields must be registered");

  const ruleName = correlationId("SitMeterRule");
  const rule = await apiJson<Record<string, unknown>>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: ruleName, category: "fraud", severity: "high", messageTypeCode: code,
      condition: { kind: "amount_gte", field: "intervalKwh", value: 500 },
    }),
  });
  assert.equal(rule.status, 200, `rule must stage against the registered scheme: ${JSON.stringify(rule.body)}`);
  assert.equal((rule.body as { condition_json?: { kind?: string } }).condition_json?.kind, "amount_gte");
});

// ---- edge case: the boundary of what the current (narrow) category list accepts -------------

test("BUC11-RB-2 (edge): category matching is case-insensitive at the boundary of the allowed set", async () => {
  const code = correlationId("sit.meter.telemetry.edge");
  const schema = await createMeterSchema(code);
  assert.equal(schema.status, 200, JSON.stringify(schema.body));

  const ruleName = correlationId("SitMeterRuleEdge");
  // "AML" (uppercase) is the boundary: the narrowest-but-still-allowed category, exercising the
  // validator's own lowercase-normalization path rather than a value clearly inside or outside it.
  const rule = await apiJson<Record<string, unknown>>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: ruleName, category: "AML", severity: "medium", messageTypeCode: code,
      condition: { kind: "field_equals", field: "deviceStatusCode", value: "TAMPER_SUSPECTED" },
    }),
  });
  assert.equal(rule.status, 200, `an allowed category must be accepted case-insensitively: ${JSON.stringify(rule.body)}`);
  assert.equal((rule.body as { category?: string }).category, "aml");
});

// ---- adversarial / negative cases: the two confirmed, currently-broken paths -----------------

test("BUC11-RB-3 (adversarial, IMP-BUC113): an unknown familyCode must be rejected with 400, not crash with an opaque 500", async () => {
  const code = correlationId("sit.meter.telemetry.badfamily");
  const result = await createMeterSchema(code, "energy-utilities");
  // Confirmed live 2026-11-24: this currently returns 500 {"error":{"code":"internal", ...}} --
  // an unhandled FK violation against message_families(code) (db/migrations/002_catalogue.sql:16),
  // because createCustomMessageType() (apps/api/src/modules/catalogue.ts:250-275) never validates
  // familyCode against the known list before INSERT. A buyer naming their own industry grouping
  // (as an energy & utilities tenant naturally would, to keep its five schemes together) gets an
  // internal-error page instead of an actionable message.
  assert.notEqual(result.status, 500, `IMP-BUC113: an unknown familyCode must not crash the API: ${JSON.stringify(result.body)}`);
  assert.equal(result.status, 400, `IMP-BUC113: expected a 400 validation error naming the bad family code, got ${result.status}: ${JSON.stringify(result.body)}`);
});

test("BUC11-RB-4 (adversarial, IMP-BUC129): a data-quality-flavoured category that actually describes an energy & utilities rule must be acceptable, not rejected as fraud/sanctions/aml", async () => {
  const code = correlationId("sit.meter.telemetry.badcategory");
  const schema = await createMeterSchema(code);
  assert.equal(schema.status, 200, JSON.stringify(schema.body));

  const ruleName = correlationId("SitMeterRuleDataQuality");
  const rule = await apiJson<Record<string, unknown>>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: ruleName, category: "data_quality", severity: "high", messageTypeCode: code,
      condition: { kind: "amount_gte", field: "voltage", value: 260 },
    }),
  });
  // Confirmed live 2026-11-24: this currently 422s with "category must be sanctions, fraud, or
  // aml" (apps/api/src/modules/detectionRules.ts:19,104), forcing a meter-anomaly, carbon
  // double-counting, REC generation-mismatch, cargo volume/quality, or position-limit rule to be
  // mislabeled as one of three unrelated financial-crime categories just to be created at all.
  assert.equal(rule.status, 200, `IMP-BUC129: a data-quality category must be accepted for a non-financial-crime rule, got ${rule.status}: ${JSON.stringify(rule.body)}`);
  assert.equal((rule.body as { category?: string }).category, "data_quality");
});
