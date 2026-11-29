// Business case 036 (docs/business-cases/036-digital-wallet-super-app-fraud.md): a fraud-ops
// lead proves that an aggregate (velocity) rule can catch a burst of high-value P2P transfers to
// the same beneficiary inside a short window -- the capability the case's "device-change then
// high-value transfer" and "account-takeover" scenarios actually rely on -- and confirms, with
// direct API evidence, the gap IMP-BUC095/031 file against the case text: the Rule Bench engine
// has no ordered "event A then event B then event C" condition kind. An aggregate counts or sums
// unordered events inside a time window (proven here); it does not check that a password reset
// happened BEFORE a beneficiary add happened BEFORE a transfer, only that qualifying events
// happened near each other in time. The case's workflow step 2 names the takeover sequence as
// something built "on the Rule Canvas" -- this run shows the API itself refuses any attempt to
// express it, which is the authoritative layer under the Canvas.
//
// Scope, per the case's own "What Sand Bench does not do here" (section 6): a live
// hold/release decision on a real transfer is out of scope; every account/device/transfer here
// is a Wave 1 rule-engine condition tree exercised directly through the API, not a real wallet.
//
// Evidence for the gap this file proves (read before trusting the case text):
//  - apps/api/src/modules/ruleEngine/kinds.ts lines 9-17, 25, 33: the only two generations of
//    condition kind are the four legacy leaves and the Wave 1 leaves (compare, geography,
//    aggregate); "sequences" are named explicitly as "deliberately absent". CANVAS_LEAF_KINDS
//    (line 33) does not even include "aggregate", so a velocity rule cannot be drawn on the
//    Rule Canvas at all today -- it is authored through the JSON rule API only.
//  - apps/api/src/modules/ruleEngine/conditions.ts line 153: `condition.kind must be compare,
//    geography or aggregate` -- the exact refusal this file's RW129-3 reproduces live.
//  - apps/api/src/modules/ruleEngine/sequence.ts lines 1-27: an aggregate's "sequence" is an
//    unordered set of messages grouped and windowed by time, not an ordered event-type pattern.
//
// Pattern: sit/cases/73r-rule-bench-wave1-model.sit.ts's apiJson helper and rule-cleanup idiom.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Rule = { id: string; etag: string; name: string; condition_json?: Record<string, unknown> };
const created: Rule[] = [];

after(async () => {
  for (const rule of created) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

const TYPE = "pain.001.001.09";
const AMOUNT = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", fieldId: "instdAmt" };
const PAYEE = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" };

/** A burst of 2+ high-value transfers to the same beneficiary inside one hour -- the shape of
 *  "high-value P2P transfer moments after a device change" the case's overview describes. */
function velocityCondition(threshold: number) {
  return {
    kind: "aggregate" as const,
    function: "count" as const,
    groupBy: [PAYEE],
    window: { type: "sliding" as const, length: "PT1H", timezone: "UTC" },
    includeCurrent: true,
    filter: { kind: "compare", path: AMOUNT, operator: "gte", value: 9000 },
    operator: "gte" as const,
    threshold,
  };
}

test("BUC036-1 a device-change-to-transfer velocity burst is an aggregate rule, available through the API today", async () => {
  const name = correlationId("SitWalletVelocity");
  const condition = velocityCondition(2);
  const preview = await apiJson<{ data: { dsl: string; sequence: boolean; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition, category: "fraud", severity: "high", nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.data.sequence, true, "a velocity/aggregate rule is judged over a sequence of events, not one message");
  assert.match(preview.body.data.dsl, /count\(events\) where .* per .*Cdtr\/Nm over sliding PT1H \(UTC, including this event\) >= 2/);
  assert.deepEqual(preview.body.data.problems, []);

  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition, nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  created.push(res.body);
  assert.equal((res.body.condition_json as { kind?: string }).kind, "aggregate", "the saved rule keeps the aggregate leaf, confirming it is a real, persisted velocity rule, not just a preview");
});

test("BUC036-2 edge case: an aggregate threshold must be a whole number of events, so a fractional 'count' boundary is refused before it can under- or over-flag", async () => {
  const name = correlationId("SitWalletVelocityFractional");
  const condition = velocityCondition(1.5); // a shopper/wallet-policy typo such as "1.5 transfers" must not silently save
  const res = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition, nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.match(JSON.stringify(res.body), /aggregate count counts events, so the threshold must be a whole number/);
  const stored = (await apiJson<{ data: Rule[] }>("/api/v1/rules")).body.data.filter((r) => r.name === name);
  assert.deepEqual(stored, [], "a rule with an invalid threshold must never be persisted");
});

test("BUC036-3 adversarial: an ordered password-reset-then-beneficiary-add-then-transfer sequence is not a condition kind the rule engine accepts", async () => {
  const name = correlationId("SitWalletTakeoverSequence");
  const orderedSequence = {
    kind: "sequence",
    steps: [
      { eventType: "password_reset" },
      { eventType: "beneficiary_add" },
      { eventType: "transfer" },
    ],
    within: "PT30M",
  };
  const res = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition: orderedSequence, nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.match(
    JSON.stringify(res.body),
    /condition\.kind must be amount_gte, country_in, country_not_in, field_equals, all, any, or not, or one of compare, geography, aggregate/,
    "the engine has no ordered-event-sequence condition kind -- it refuses the request outright, it does not silently accept and ignore the ordering"
  );
  const stored = (await apiJson<{ data: Rule[] }>("/api/v1/rules")).body.data.filter((r) => r.name === name);
  assert.deepEqual(stored, [], "the ordered-sequence attempt must never be persisted as if it were supported");
});
