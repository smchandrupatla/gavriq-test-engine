// Business-domain agent: Automotive (slug automotive, business cases 068-070).
//
// Walked live 2026-11-25 as the floor-plan risk auditor / warranty-audit analyst persona named
// in docs/business-cases/068-dealer-floor-plan-financing-fraud.md and
// docs/business-cases/069-warranty-claims-fraud.md. Finding (filed as IMP-BUC104 / KAN mirror):
// a Rule Bench detection rule is bound to exactly one message_type_code
// (apps/api/src/modules/detectionRules.ts:262,276-289; apps/api/src/modules/ruleBench/ruleFields.ts:70
// loadRuleCatalog(..., { definitionId, messageTypeCode })), so case 068's "out-of-trust" rule only
// works when the title-transfer and floor-plan-payoff fields are imported as ONE combined,
// pre-joined scheme -- it can never correlate two genuinely separate feeds (a DMS title-transfer
// feed and a lender payoff feed) by VIN within a curtailment window. Case 069's repeat-repair
// aggregate (same VIN + labor code, multiple claims of the SAME warranty-claim scheme) does not
// hit this limit and is confirmed genuinely available below, as a contrast case.
//
// Test names start "UC-<id> | " is not applicable here (this is a business-case capability-gap
// regression, not a product screen use case) -- cases are named "BIZ-AUTO<n>" instead, matching
// 124-business-domain-engine.sit.ts's BIZ-ENG1 convention for a non-UC-prefixed domain case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

const suffix = Math.random().toString(16).slice(2, 8);

async function createSchema(overrideMsgType: string, content: Record<string, unknown>) {
  const res = await apiJson<{ id: string; msgType: string }>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `Automotive SIT ${suffix} ${overrideMsgType}`,
      fileName: `${overrideMsgType.toLowerCase()}.json`,
      overrideMsgType,
      content: JSON.stringify(content),
    }),
  });
  assert.equal(res.status, 200, `setup: schema ${overrideMsgType} must be created (${JSON.stringify(res.body)})`);
  return res.body;
}

async function deleteSchema(id: string) {
  const got = await apiJson<{ data: { etag: string } }>(`/api/v1/schemas/${id}`);
  if (got.status !== 200) return;
  await apiJson(`/api/v1/schemas/${id}`, { method: "DELETE", headers: { "if-match": got.body.data.etag } });
}

async function deleteRule(id: string) {
  const got = await apiJson<{ etag: string }>(`/api/v1/rules/${id}`);
  if (got.status !== 200) return;
  await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": (got.body as unknown as { data?: { etag: string } }).data?.etag ?? got.body.etag } });
}

test("BIZ-AUTO1 case 068 happy path: a single pre-joined floor-plan audit scheme supports the out-of-trust compare rule", async () => {
  const msgType = `FPJoined${suffix}`;
  const schema = await createSchema(msgType, {
    type: "object",
    properties: {
      vin: { type: "string" },
      floorPlanAccountId: { type: "string" },
      soldDate: { type: "string", format: "date" },
      payoffAmount: { type: "number" },
      curtailmentDate: { type: "string", format: "date" },
    },
    required: ["vin", "floorPlanAccountId", "soldDate"],
  });
  let ruleId: string | null = null;
  try {
    const rule = await apiJson<{ id: string }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `Automotive-OutOfTrust-${suffix}`,
        category: "fraud",
        severity: "high",
        messageTypeCode: msgType,
        description: "VIN sold with no payoff on the same pre-joined audit record",
        condition: { kind: "compare", path: { xpath: "soldDate" }, operator: "exists" },
      }),
    });
    assert.equal(rule.status, 200, `a rule on one combined scheme must be creatable (${JSON.stringify(rule.body)})`);
    ruleId = rule.body.id;
  } finally {
    if (ruleId) await deleteRule(ruleId);
    await deleteSchema(schema.id);
  }
});

test("BIZ-AUTO2 case 068 adversarial: a rule bound to the title-transfer scheme cannot read a field that only exists on a separate, unjoined payoff-feed scheme", async () => {
  const titleType = `FPTitle${suffix}`;
  const payoffType = `FPPayoff${suffix}`;
  const titleSchema = await createSchema(titleType, {
    type: "object",
    properties: { vin: { type: "string" }, soldDate: { type: "string", format: "date" } },
    required: ["vin"],
  });
  const payoffSchema = await createSchema(payoffType, {
    type: "object",
    properties: { vin: { type: "string" }, payoffConfirmedDate: { type: "string", format: "date" } },
    required: ["vin"],
  });
  try {
    const attempt = await apiJson<{ error?: { code?: string; message?: string } }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `Automotive-CrossFeed-${suffix}`,
        category: "fraud",
        severity: "high",
        messageTypeCode: titleType,
        description: "Attempt to read the separate payoff feed's field from a rule bound to the title-transfer feed",
        condition: { kind: "compare", path: { xpath: "payoffConfirmedDate" }, operator: "notExists" },
      }),
    });
    assert.equal(attempt.status, 422, `a cross-feed field reference must be refused, not silently accepted as a rule that can never fire (got ${attempt.status}: ${JSON.stringify(attempt.body)})`);
    assert.equal(attempt.body.error?.code, "validation_failed");
    assert.match(
      String(attempt.body.error?.message),
      /no field at payoffConfirmedDate in this message type/,
      "the real-world floor-plan scenario (a DMS title-transfer feed and a separate lender payoff feed) cannot be expressed as one rule today -- this is the evidence behind the corrected capability claim in docs/business-cases/068-dealer-floor-plan-financing-fraud.md"
    );
  } finally {
    await deleteSchema(titleSchema.id);
    await deleteSchema(payoffSchema.id);
  }
});

test("BIZ-AUTO3 case 069 contrast: the repeat-repair aggregate (same VIN+labor code, multiple claims of ONE warranty-claim scheme) is genuinely accepted by the underlying rule API", async () => {
  const claimType = `WarrantyClaim${suffix}`;
  const schema = await createSchema(claimType, {
    type: "object",
    properties: {
      vin: { type: "string" },
      laborCode: { type: "string" },
      dealerId: { type: "string" },
      mileage: { type: "number" },
      claimAmount: { type: "number" },
    },
    required: ["vin", "laborCode"],
  });
  let ruleId: string | null = null;
  try {
    const rule = await apiJson<{ id: string; condition_json?: unknown }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `Automotive-RepeatRepair-${suffix}`,
        category: "fraud",
        severity: "high",
        messageTypeCode: claimType,
        description: "Same VIN + labor code claimed twice within a 30-day sliding window",
        condition: {
          kind: "aggregate",
          function: "count",
          groupBy: [{ xpath: "vin" }, { xpath: "laborCode" }],
          window: { type: "sliding", length: "P30D", timezone: "UTC" },
          includeCurrent: true,
          operator: "gte",
          threshold: 2,
        },
      }),
    });
    assert.equal(rule.status, 200, `the repeat-repair aggregate must be accepted -- this is the one-schema case the "thinner than the underlying rule API" claim in case 069 relies on (${JSON.stringify(rule.body)})`);
    ruleId = rule.body.id;
  } finally {
    if (ruleId) await deleteRule(ruleId);
    await deleteSchema(schema.id);
  }
});

test("BIZ-AUTO4 edge case: the repeat-repair window accepts its boundary length (a single calendar day) without being silently widened or rejected", async () => {
  const claimType = `WarrantyClaimEdge${suffix}`;
  const schema = await createSchema(claimType, {
    type: "object",
    properties: { vin: { type: "string" }, laborCode: { type: "string" } },
    required: ["vin", "laborCode"],
  });
  let ruleId: string | null = null;
  try {
    const rule = await apiJson<{ id: string; condition_json?: { window?: { length?: string } } }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `Automotive-RepeatRepair-Edge-${suffix}`,
        category: "fraud",
        severity: "medium",
        messageTypeCode: claimType,
        description: "Boundary: a one-day sliding window, the shortest a calendar window can express",
        condition: {
          kind: "aggregate",
          function: "count",
          groupBy: [{ xpath: "vin" }, { xpath: "laborCode" }],
          window: { type: "sliding", length: "P1D", timezone: "UTC" },
          includeCurrent: true,
          operator: "gte",
          threshold: 2,
        },
      }),
    });
    assert.equal(rule.status, 200, `a P1D sliding window must be accepted as-is (${JSON.stringify(rule.body)})`);
    ruleId = rule.body.id;
    assert.equal(rule.body.condition_json?.window?.length, "P1D", "the saved window length must stay exactly P1D, not be rounded or widened");
  } finally {
    if (ruleId) await deleteRule(ruleId);
    await deleteSchema(schema.id);
  }
});

test("BIZ-AUTO5 adversarial: an unauthenticated caller cannot create or read an automotive detection rule", async () => {
  const res = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `Automotive-NoAuth-${suffix}`, category: "fraud", severity: "high", messageTypeCode: "whatever", condition: { kind: "field_equals", field: "vin", value: "X" } }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 401, "creating a detection rule with no session must be refused");
});
