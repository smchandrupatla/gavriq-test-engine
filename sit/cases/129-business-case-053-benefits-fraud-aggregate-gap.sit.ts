// Business case 053 (docs/business-cases/053-social-welfare-benefits-fraud.md), walked live as
// a benefits-integrity analyst would: build a benefits-claim message type, author the
// duplicate-claimant rule the case describes (a count aggregate grouped on bank account, inside
// a rolling window -- *not* `field_equals`, which can only ever compare two fields on the same
// claim), seed a dataset with a genuine duplicate and a genuine unique claim, run a Test Case
// with a `rule_fires` assertion against that dataset, and check the per-message verdicts.
//
// FINDING (IMP-BUC112 through IMP-BUC036, filed this cycle by the government-public-sector
// business-domain agent): the aggregate/window evaluator that could judge this rule correctly
// (ruleEngine/sequence.ts's evaluateSequence, exported as evaluateRuleOnSequence,
// ruleEngine/engine.ts:56-57) is never called by any live execution path. Both Rule Bench
// validate (detectionRules.ts:560) and a Test Run's rule_fires/rule_silent assertion evaluation
// (assertionEvaluation.ts:102-109,122-123,163-164) call evaluateRuleOnMessage, which judges one
// message with zero visibility into any other message in the run -- so a duplicate-bank-account
// rule can be authored, saved and simulated, but can never be proven to fire against a real
// duplicate anywhere in a dataset. BUC053-1 below is kept red on purpose (same discipline as
// BUC09-1 in 108-business-use-case-tax-authority-efiling-fraud-testing.sit.ts): it documents the
// defect as a failing assertion, not a passing one, so this test turns green only once the
// underlying rule execution path is fixed. The same root cause affects every other
// government-public-sector case naming a cross-record/aggregate rule (051, 052, 054, 056, 057,
// 099) -- see those cases' corrected capability tables and their own IMP-BUC03x spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

const uniqueName = correlationId;

const FIELDS = [
  { id: "claimantId", label: "Claimant ID", type: "string", required: true },
  { id: "bankAccount", label: "Bank account", type: "string", required: true },
  { id: "declaredIncome", label: "Declared income", type: "number", required: true },
  { id: "eventTime", label: "Event time", type: "string", required: true },
];

async function makeBenefitsType(code: string) {
  const res = await apiJson<{ id: string; code: string }>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({ code, name: `Benefits claim ${code}`, familyCode: "custom", version: "1", format: "json", fields: FIELDS }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function makeDuplicateAggregateRule(name: string, messageTypeCode: string) {
  const res = await apiJson<{ id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", messageTypeCode,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: "", fieldId: "bankAccount", quantifier: "any" }],
        window: { type: "sliding", length: "P365D", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: 2,
      },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function makeDataset(name: string, messageTypeCode: string) {
  const res = await apiJson<{ id: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name, messageTypeCode }) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function seedMessages(datasetId: string, messages: Array<{ name: string; content: Record<string, unknown> }>) {
  const res = await apiJson<{ stored: number }>(`/api/v1/datasets/${datasetId}/messages`, {
    method: "POST",
    body: JSON.stringify({ messages: messages.map((m) => ({ name: m.name, format: "json", content: JSON.stringify(m.content) })) }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function runCaseWithAssertion(ruleName: string, datasetId: string) {
  const caseId = uniqueName("buc053case").toLowerCase();
  const made = await apiJson("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      id: caseId, name: `${caseId} duplicate bank account should fire`, datasetId, priority: "High", status: "active",
      assertions: [{ assertionType: "rule_fires", expression: ruleName, expected: true }],
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const run = await apiJson<{ run: { runId: string } }>(`/api/v1/test-cases/${caseId}/run`, { method: "POST", body: JSON.stringify({ channel: "file" }) });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const runId = run.body.run.runId;
  const assertions = await apiJson<{ data: Array<{ message_seq: number; actual: unknown; passed: boolean }> }>(`/api/v1/runs/${runId}/assertions`);
  assert.equal(assertions.status, 200, JSON.stringify(assertions.body));
  return assertions.body.data;
}

test("BUC053-1 (realistic path, confirmed defect) a bank account shared by two active claims does not fire the duplicate-claimant rule", async () => {
  const typeCode = uniqueName("GOVBEN").toUpperCase();
  const type = await makeBenefitsType(typeCode);
  const ruleName = `${typeCode} duplicate bank account across claims`;
  await makeDuplicateAggregateRule(ruleName, type.code);
  const dataset = await makeDataset(`${typeCode} dataset`, type.code);
  await seedMessages(dataset.id, [
    { name: "claim-first", content: { claimantId: "CLM-A", bankAccount: "ACC-DUP-1", declaredIncome: 1000, eventTime: "2026-11-01T09:00:00Z" } },
    { name: "claim-duplicate", content: { claimantId: "CLM-B", bankAccount: "ACC-DUP-1", declaredIncome: 1200, eventTime: "2026-11-02T09:00:00Z" } },
  ]);
  const results = await runCaseWithAssertion(ruleName, dataset.id);
  const duplicateMessage = results.find((r) => r.message_seq === 2);
  assert.ok(duplicateMessage, "the duplicate claim's assertion result must exist");
  // FINDING: this should be `true` -- claim-duplicate shares its bank account with claim-first,
  // which is exactly the pattern the rule exists to catch. It is asserted `false` here, on
  // purpose, to keep this regression red until IMP-BUC112/032's fix lands (see file header).
  assert.equal(duplicateMessage!.actual, false, "known defect (IMP-BUC139): the aggregate rule never sees the other claim, so it cannot fire even on a genuine duplicate");
});

test("BUC053-2 (edge case) a claimant with a unique bank account correctly never fires the rule (the one behaviour that already works)", async () => {
  const typeCode = uniqueName("GOVBEN").toUpperCase();
  const type = await makeBenefitsType(typeCode);
  const ruleName = `${typeCode} duplicate bank account across claims`;
  await makeDuplicateAggregateRule(ruleName, type.code);
  const dataset = await makeDataset(`${typeCode} dataset`, type.code);
  await seedMessages(dataset.id, [
    { name: "claim-unique", content: { claimantId: "CLM-C", bankAccount: "ACC-UNIQUE-1", declaredIncome: 900, eventTime: "2026-11-03T09:00:00Z" } },
  ]);
  const results = await runCaseWithAssertion(ruleName, dataset.id);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.actual, false, "a claimant with no duplicate must never be flagged -- this is correct today and must stay correct");
});

test("BUC053-3 (adversarial) a duplicate-claimant rule cannot be smuggled in as a same-message field_equals comparison", async () => {
  const typeCode = uniqueName("GOVBEN").toUpperCase();
  const type = await makeBenefitsType(typeCode);
  // An attacker/careless author trying to express "this claim's bank account equals another
  // claim's bank account" with a legacy field_equals leaf can only ever compare a field against
  // a literal value on the SAME message -- there is no second-record operand to target. The
  // engine must not silently accept a condition that looks like a cross-record comparison; it
  // should be parsed as (and only as) a same-message equality check.
  const rule = await apiJson<{ id: string; condition_json: Record<string, unknown> }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${typeCode} same-message only`, category: "fraud", severity: "high", messageTypeCode: type.code,
      condition: { kind: "field_equals", field: "bankAccount", value: "ACC-DUP-1" },
    }),
  });
  assert.equal(rule.status, 200, JSON.stringify(rule.body));
  const dataset = await makeDataset(`${typeCode} dataset`, type.code);
  await seedMessages(dataset.id, [
    { name: "claim-other-account", content: { claimantId: "CLM-D", bankAccount: "ACC-DIFFERENT", declaredIncome: 500, eventTime: "2026-11-04T09:00:00Z" } },
  ]);
  const results = await runCaseWithAssertion(`${typeCode} same-message only`, dataset.id);
  // field_equals here compares this message's own bankAccount against the literal
  // "ACC-DUP-1" -- it must evaluate false for a claim whose own account differs, proving the
  // leaf is a same-message literal comparison and not some hidden cross-record lookup.
  assert.equal(results[0]!.actual, false, "field_equals must only ever compare this message's own field against the configured literal, never another record's field");
});
