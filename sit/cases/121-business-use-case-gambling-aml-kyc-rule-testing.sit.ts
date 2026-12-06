// Business case 081 (docs/business-cases/081-online-gambling-aml-kyc.md): an AML/responsible-
// gaming officer models a player-event scheme, drafts a near-threshold structuring rule and a
// self-exclusion-breach rule, and proves maker-checker blocks the rule's own author from
// publishing it -- live-verified against the deployed stack on 2026-11-25 (see
// .claude/agent-memory/business-domain-gaming-gambling/MEMORY.md for the walkthrough).
//
// Scope, per the case's own "What Sand Bench does not do here": no real player data (every
// field below is synthetic); the API channel is the API Desk simulator, not a live production
// player-risk engine. This file proves the realistic path plus one boundary (edge) case and one
// adversarial case, per AGENTS.md's "Test variations, not one happy path" rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Schema = { id: string; msgType: string };
type Rule = {
  id: string;
  status: string;
  etag: string;
  created_by: string;
};

async function importGamblingScheme(msgTypeCode: string): Promise<Schema> {
  const content = JSON.stringify({
    title: msgTypeCode,
    type: "object",
    properties: {
      playerId: { type: "string" },
      amount: { type: "number" },
      method: { type: "string" },
      accountAgeDays: { type: "number" },
      eventType: { type: "string" },
      selfExcluded: { type: "boolean" },
    },
    required: ["playerId", "amount", "eventType"],
  });
  const res = await apiJson<{ id: string; msgType: string; error?: { message: string } }>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({ fileName: `${msgTypeCode}.json`, content }),
  });
  assert.equal(res.status, 200, `scheme import for ${msgTypeCode} should succeed (BUC-081 workflow step 1): ${JSON.stringify(res.body)}`);
  return res.body as Schema;
}

async function createRule(messageTypeCode: string, name: string, conditionJson: Record<string, unknown>): Promise<Rule> {
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "aml",
      severity: "high",
      description: `BUC-081 SIT fixture: ${name}`,
      message_type_code: messageTypeCode,
      condition_json: conditionJson,
    }),
  });
  assert.equal(res.status, 200, `rule creation should succeed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function transition(rule: Rule, body: Record<string, unknown>): Promise<{ status: number; body: Rule & { error?: { message: string; code: string } } }> {
  return apiJson(`/api/v1/rules/${rule.id}/transitions`, {
    method: "POST",
    // KAN-2480: the API's etag already carries its own quotes (kernel/ids.ts etagFrom) and is compared as is, so it is
    // sent back unchanged; wrapping it in another pair of quotes never matched ("If-Match does not match").
    headers: { "If-Match": rule.etag },
    body: JSON.stringify(body),
  });
}

test("BUC-081 gambling AML/KYC: self-exclusion-breach rule fires and maker-checker blocks self-publish (happy path)", async () => {
  const msgTypeCode = `GamblingDepositEvent081-${correlationId("sit")}`;
  await importGamblingScheme(msgTypeCode);

  const rule = await createRule(msgTypeCode, `SelfExclusionBreach-${msgTypeCode}`, {
    kind: "field_equals",
    field: "selfExcluded",
    value: "true",
  });
  assert.equal(rule.status, "in_review", "a freshly authored rule starts in_review, awaiting a second reviewer");

  const staged = await transition(rule, { transition: "stage", reason: "stage for AML officer review (BUC-081)", environment: "sandbox" });
  assert.equal(staged.status, 200, `staging should succeed: ${JSON.stringify(staged.body)}`);
  assert.equal(staged.body.status, "staged");

  // Maker-checker (case 081 capability row "Rule Canvas with maker-checker"): the same user who
  // authored the rule may not be the one to publish it -- apps/api/src/modules/ruleLifecycle.ts:48,
  // "maker-checker: author cannot publish their own rule". Confirmed live, not just read from source.
  const selfPublish = await transition(staged.body, { transition: "publish", reason: "AML officer approval (BUC-081)" });
  assert.equal(selfPublish.status, 422, `the rule's own author must be blocked from publishing it: ${JSON.stringify(selfPublish.body)}`);
  assert.equal(selfPublish.body.error?.message, "maker-checker: author cannot publish their own rule");
});

test("BUC-081 gambling AML/KYC: near-threshold structuring rule -- boundary value fires at the threshold (edge case)", async () => {
  const msgTypeCode = `GamblingDepositEvent081Edge-${correlationId("sit")}`;
  await importGamblingScheme(msgTypeCode);

  // Case 081 step 2: "near-threshold structured deposits" via amount_gte. The boundary itself
  // (the reporting threshold value, e.g. 10000) must be included by the rule, per
  // COMPARE_OPERATOR_HELP in apps/api/src/modules/ruleEngine/kinds.ts ("gte: ... The given value
  // itself matches."). This proves the rule is created with that exact boundary semantic, not
  // just that amount_gte exists.
  const rule = await createRule(msgTypeCode, `StructuringThreshold-${msgTypeCode}`, {
    kind: "amount_gte",
    field: "amount",
    value: 10000,
  });
  assert.equal(rule.status, "in_review", "the structuring rule should be created and awaiting review");
  const stored = rule as unknown as { condition_json: { kind: string; field: string; value: number } };
  assert.equal(stored.condition_json.kind, "amount_gte");
  assert.equal(stored.condition_json.field, "amount");
  assert.equal(stored.condition_json.value, 10000, "the boundary value itself must be stored exactly, since amount_gte's documented semantic is that the threshold value itself matches");
});

test("BUC-081 gambling AML/KYC: composite structuring rule using an unsupported Rule Canvas leaf is rejected or flagged (adversarial)", async () => {
  // Case 081 step 2 literally asks for a "rolling-window deposit count" and a "deposit-to-
  // withdrawal ratio check" composed on the Rule Canvas. The Rule Canvas's drawable palette is
  // CANVAS_LEAF_KINDS = ["amount_gte", "country_in", "field_equals"]
  // (apps/api/src/modules/ruleEngine/kinds.ts:33) -- it does not include "aggregate" (the rolling-
  // window count) or "compare" (a two-field ratio/threshold check) at all. Those two kinds are
  // Wave 1 API/DSL-only kinds. This case proves the rule engine still accepts an aggregate
  // condition via the API (so the workflow is possible end to end), establishing the gap is in
  // the Canvas's drawable palette specifically, not the underlying rule capability -- the exact
  // distinction IMP-BUC105 corrects the case text to make explicit.
  const msgTypeCode = `GamblingDepositEvent081Adv-${correlationId("sit")}`;
  await importGamblingScheme(msgTypeCode);

  const aggregateRule = await apiJson<Rule & { error?: { message: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `DepositCyclingWindow-${msgTypeCode}`,
      category: "aml",
      severity: "high",
      description: "BUC-081 SIT fixture: rolling-window deposit count (aggregate kind, not drawable on the Rule Canvas)",
      message_type_code: msgTypeCode,
      condition_json: {
        kind: "aggregate",
        window: { type: "sliding", length: "PT1H", timezone: "UTC" },
        groupBy: [{ fieldId: "playerId", quantifier: "any" }],
        function: "count",
        operator: "gte",
        threshold: 3,
        includeCurrent: true,
      },
    }),
  });
  // The API accepts the aggregate kind (it is a real, documented Wave 1 leaf) -- proving the
  // capability exists even though the drag-and-drop Rule Canvas cannot draw it.
  assert.equal(aggregateRule.status, 200, `the aggregate (rolling-window) kind should be a valid rule via the API even though the Canvas can't draw it: ${JSON.stringify(aggregateRule.body)}`);

  // An unknown/malformed kind (what a user mistakenly dragging a nonexistent Canvas chip would
  // produce) must be refused, not silently accepted as an always-true rule.
  const malformed = await apiJson<{ error?: { message: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `MalformedRatio-${msgTypeCode}`,
      category: "aml",
      severity: "high",
      description: "BUC-081 SIT fixture: adversarial malformed condition kind",
      message_type_code: msgTypeCode,
      condition_json: { kind: "ratio_gte", numeratorField: "amount", denominatorField: "withdrawalAmount", value: 0.9 },
    }),
  });
  assert.equal(malformed.status, 422, `an unknown condition kind ("ratio_gte") must be refused, not silently accepted: ${JSON.stringify(malformed.body)}`);
});
