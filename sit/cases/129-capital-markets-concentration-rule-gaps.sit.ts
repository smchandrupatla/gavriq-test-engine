// Capital markets business-domain agent — IMP-BUC068 (aggregate/concentration conditions
// never evaluated across a real message sequence) and IMP-BUC069 (no assertion type compares
// a field on one delivered message to a field on a different delivered message), found while
// reviewing business cases 013 (trade surveillance), 031 (OMS fill-equals-allocation), 033
// (CCP give-up/take-up novation match), 034 (securities-lending concentration), 035 (best-ex
// venue-concentration drift) — docs/business-cases/013-, 031-, 033-, 034-, 035-*.md.
//
// This file proves the gap deterministically and safely (no tenant-wide field-rule mutation,
// no reliance on random data happening to collide): a `count` aggregate's groupBy key is a
// boolean field, so a batch of N generated messages is guaranteed, by the pigeonhole
// principle, to put at least N/2 messages in one of only two groups. A true cross-message
// aggregate (`evaluateRuleOnSequence`, apps/api/src/modules/ruleEngine/engine.ts:56) would
// therefore certainly flag most of the batch once the per-group count crosses a modest
// threshold; the single-message evaluator actually wired into every production call site
// (`evaluateRuleOnMessage`, judging "a sequence of just that one" per its own doc comment)
// can mathematically never flag a single message on a count->=N/4 threshold, since one
// message's own group-of-one count is always exactly 1. That half of the comparison needs
// no randomness assumption at all -- it is true for any N>=1.
//
// Imports apps/api source directly to independently recompute the correct, sequence-aware
// verdict from the exact same generated batch (same messageTypeCode/fields/seed/count the
// live `/rules/:id/validate` endpoint uses, apps/api/src/modules/detectionRules.ts:549-560)
// and compares it against what the live API actually returns -- precedent for a SIT case
// importing API source directly is sit/cases/74f-selenium-create-schema-iso-catalog.sit.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { generateBatch } from "../../apps/api/src/modules/generator.ts";
import { evaluateRuleOnMessage, evaluateRuleOnSequence } from "../../apps/api/src/modules/ruleEngine/engine.ts";
import { fieldCatalogFromMessageType } from "../../apps/api/src/modules/ruleEngine/engine.ts";

type MessageType = { id: string; code: string; etag: string; fields: Array<{ id: string; type: string }> };
type Rule = { id: string; etag: string; condition_json?: unknown; message_type_code?: string; null_policy?: unknown };
type ValidateResult = { triggered: number; cases: number; passRate: number };

const cleanupFns: Array<() => Promise<void>> = [];
after(async () => { for (const fn of cleanupFns.reverse()) await fn().catch(() => undefined); });

test("IMP-BUC068 — a count-aggregate concentration rule is never evaluated across a real message sequence by the live /rules/:id/validate endpoint", async () => {
  const code = correlationId("SIT_CM_CONC").toUpperCase().replace(/-/g, "_").slice(0, 40);
  const created = await apiJson<MessageType>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code,
      name: "SIT capital-markets concentration test",
      familyCode: "capital-markets",
      version: "1.0",
      format: "json",
      fields: [
        { id: "counterpartyBucket", label: "Counterparty bucket", type: "boolean", required: true },
        { id: "instrumentId", label: "Instrument ID", type: "string", required: true },
      ],
    }),
  });
  assert.equal(created.status, 200, `message type create failed: ${JSON.stringify(created.body)}`);
  const messageTypeCode = created.body.code;
  cleanupFns.push(async () => { await apiJson(`/api/v1/message-types/${messageTypeCode}`, { method: "DELETE" }); });

  const ruleName = correlationId("SIT_CM_CONC_RULE");
  const THRESHOLD = 5; // out of COUNT=20, pigeonhole guarantees >= 10 in one of the 2 boolean buckets
  const condition = {
    kind: "aggregate", function: "count",
    groupBy: [{ fieldId: "counterpartyBucket" }],
    window: { type: "sliding", length: "P1Y", timezone: "UTC" },
    includeCurrent: true, operator: "gte", threshold: THRESHOLD,
  };
  const ruleRes = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: ruleName, category: "fraud", severity: "high", condition, messageTypeCode }),
  });
  assert.equal(ruleRes.status, 200, `rule create failed (condition shape may need adjustment on a future API version): ${JSON.stringify(ruleRes.body)}`);
  const rule = ruleRes.body;
  cleanupFns.push(async () => { await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": rule.etag } }); });

  const COUNT = 20;
  const liveValidate = await apiJson<ValidateResult>(`/api/v1/rules/${rule.id}/validate`, {
    method: "POST",
    body: JSON.stringify({ messageTypeCode, count: COUNT, seed: rule.id }),
  });
  assert.equal(liveValidate.status, 200, `validate failed: ${JSON.stringify(liveValidate.body)}`);
  const liveTriggered = (liveValidate.body as { triggered?: number }).triggered ?? (liveValidate.body as { result?: ValidateResult }).result?.triggered;
  assert.equal(typeof liveTriggered, "number", `validate response did not include a numeric 'triggered' count: ${JSON.stringify(liveValidate.body)}`);

  // Independently reproduce the exact same batch the server generated (same messageTypeCode,
  // fields, seed = rule.id, batchNumber "B-VAL" per detectionRules.ts:549-558) and compute
  // both the production (single-message) and the correct (sequence) verdicts.
  const fields = [
    { fieldKey: "counterpartyBucket", dataType: "boolean" },
    { fieldKey: "instrumentId", dataType: "string" },
  ];
  const messages = generateBatch(messageTypeCode, fields, { batchNumber: "B-VAL", count: COUNT, seed: rule.id });
  const catalog = fieldCatalogFromMessageType({ fields: [
    { id: "counterpartyBucket", type: "boolean" },
    { id: "instrumentId", type: "string" },
  ] } as never);
  const ruleSpec = { condition: condition as never, catalog };
  const wrongHits = messages.filter((m) => evaluateRuleOnMessage(ruleSpec, { fields: m.payload }).value === true).length;
  const sequenceOutcomes = evaluateRuleOnSequence(ruleSpec, messages.map((m) => ({ fields: m.payload })));
  const correctHits = sequenceOutcomes.filter((o) => o.value === true).length;

  // Deterministic half: a single message's own group-of-one count is always 1, which can
  // never reach THRESHOLD=5. This holds for any batch, not just this run's random draw.
  assert.equal(wrongHits, 0, "a single-message evaluation of a count>=5 aggregate must mathematically always be 0 -- if this ever fails, evaluateRuleOnMessage's aggregate handling changed and this whole finding should be re-checked");

  // Virtually certain (not assumed): COUNT=20 boolean draws into 2 buckets, THRESHOLD=5 --
  // by the pigeonhole principle at least one bucket already has >=10 members among any 20,
  // so the correct sequence-aware evaluation must find a real concentration in this batch.
  assert.ok(correctHits > 0, `expected a real cross-message concentration in this batch (20 messages, 2 boolean buckets, threshold 5) but evaluateRuleOnSequence found none -- re-check the test's own assumptions, not the product, if this fails`);

  // THE DEFECT (IMP-BUC068): the live API's own /rules/:id/validate endpoint -- the exact
  // path business cases 013/034/035 rely on to prove a concentration rule works -- reports
  // 0 hits (matching the flawed single-message evaluation) even though a true concentration
  // demonstrably exists in the same batch. This assertion is expected to FAIL until
  // IMP-BUC068 is fixed; it is the permanent regression proof for that fix, not a mistake.
  assert.equal(
    liveTriggered, correctHits,
    `IMP-BUC068: /api/v1/rules/:id/validate reported ${liveTriggered} triggered hits for a batch that genuinely contains ${correctHits} concentration hits -- the live rule-validation path evaluates each message alone (evaluateRuleOnMessage) instead of across the sequence (evaluateRuleOnSequence), so a counterparty/issuer/venue concentration rule (cases 013, 034, 035) can never be proven correct by this endpoint today.`
  );
});

test("IMP-BUC069 — no assertion type can compare a field on one delivered message to a field on a different, linked delivered message", async () => {
  const dsRes = await apiJson<{ id: string; etag: string }>("/api/v1/datasets", {
    method: "POST",
    body: JSON.stringify({ name: correlationId("sit-buc032-ds"), messageTypeCode: "pacs.008.001.08" }),
  });
  assert.equal(dsRes.status, 200, `dataset create failed: ${JSON.stringify(dsRes.body)}`);
  const datasetId = dsRes.body.id;
  cleanupFns.push(async () => {
    const fresh = await apiJson<{ etag: string }>(`/api/v1/datasets/${datasetId}`);
    if (fresh.status === 200) await apiJson(`/api/v1/datasets/${datasetId}`, { method: "DELETE", headers: { "if-match": fresh.body.etag } });
  });

  // IMP-BUC069's exact claim: the only assertion types the run evaluator recognises are
  // response_field_equals / http_status_equals / rule_fires / rule_silent
  // (apps/api/src/modules/assertionEvaluation.ts:78-110) -- none takes a second message. A
  // hypothetical "cross_message_field_equals" (what case 031's fill-equals-allocation and
  // case 033's give-up/take-up novation-match actually need) is accepted at creation (the
  // assertion-type column is free text, not an enum, by design -- see
  // evaluateAssertionAgainstMessage's final `return {..., passed: null, reason: "unknown
  // assertion type"}` branch) but can never produce a real verdict at run time.
  const created = await apiJson<{ id: string; etag: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("sit-buc032-case"),
      datasetId,
      objective: "IMP-BUC069 SIT: prove no cross-message correlation assertion exists",
      steps: [{ text: "Deliver an allocation and its originating fill", expected: "AllocQty equals LastQty on the linked execution report", testData: "", attachments: [] }],
      assertions: [{ stepIndex: 0, assertionType: "cross_message_field_equals", expression: "AllocQty==LastQty", expected: true, severity: "ERROR" }],
    }),
  });
  assert.equal(created.status, 200, `create failed: ${JSON.stringify(created.body)}`);
  const id = created.body.id;
  cleanupFns.push(async () => {
    const fresh = await apiJson<{ etag: string }>(`/api/v1/test-cases/${id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": (fresh.body as { data?: { etag: string } }).data?.etag || fresh.body.etag } });
  });

  const run = await apiJson<{ run?: { runId: string; result: string } }>(`/api/v1/test-cases/${id}/run`, { method: "POST", body: JSON.stringify({ channel: "file", count: 2 }) });
  assert.equal(run.status, 200, `run failed: ${JSON.stringify(run.body)}`);
  const outcome = run.body.run || (run.body as unknown as { result: string });
  // A run with an unevaluable (ERROR-severity) assertion must block, not silently pass --
  // same IMP-ASRT001 invariant 122-test-case-assertions.sit.ts already proves for an
  // unanswerable single-message assertion; here the assertion is unanswerable because the
  // *type itself* has no cross-message meaning anywhere in the product.
  assert.equal(outcome.result, "blocked", `IMP-BUC069: a fill-equals-allocation-style cross-message check should either be a real, evaluable assertion type or the run should clearly block as unevaluable -- got "${outcome.result}", meaning it may have silently passed/failed instead.`);
});
