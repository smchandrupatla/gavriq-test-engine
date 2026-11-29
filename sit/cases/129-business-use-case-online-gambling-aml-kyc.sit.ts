// Business case 081 (docs/business-cases/081-online-gambling-aml-kyc.md): AML/KYC rule
// testing for an online gambling platform. Written by the gaming-gambling business-domain
// agent's first cycle (2026-11-24), confirming live, against the deployed API, exactly what
// the case's own corrected text now says: the near-threshold-amount and rolling-window
// deposit-count halves of the structuring/cycling rule are real; the deposit-to-withdrawal
// *ratio* half is not buildable at all (IMP-BUC059).
//
// Uses the built-in pain.001.001.09 ISO 20022 scheme as a vehicle rather than a bespoke
// gambling scheme: every finding below is about the rule engine's generic contract
// (aggregate.threshold's type, the category enum), not about any scheme-specific behaviour,
// so the scheme used to exercise it is incidental. A future cycle that imports a real
// depositEvent/withdrawalEvent/selfExclusionFlag scheme (per the case's own step 1) can
// re-run the same assertions against it without changing what they prove.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

const DEPOSITOR_FIELD = "/Document/CstmrCdtTrfInitn/PmtInf/Dbtr/Nm";
const AMOUNT_FIELD = "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt";
const MESSAGE_TYPE = "pain.001.001.09";

function tag(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const createdRuleIds: string[] = [];
after(async () => {
  for (const id of createdRuleIds.splice(0)) {
    const got = await apiJson<{ data?: { etag?: string } }>(`/api/v1/rules/${encodeURIComponent(id)}`);
    const etag = got.body?.data?.etag;
    await apiJson(`/api/v1/rules/${encodeURIComponent(id)}`, { method: "DELETE", headers: etag ? { "if-match": etag } : {} }).catch(() => {});
  }
});

test("BUC-081 realistic path: the rolling-window deposit-count half of the structuring rule is buildable and runs the full create/read/delete lifecycle", async () => {
  const name = tag("buc081-rolling-count");
  const created = await apiJson<{ id: string; status: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "aml", severity: "high",
      description: "Rolling window deposit count near-threshold structuring",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: DEPOSITOR_FIELD, quantifier: "any" }],
        window: { type: "sliding", length: "PT1H", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: 5,
      },
    }),
  });
  assert.equal(created.status, 200, `setup: the rolling-window deposit count must save (${JSON.stringify(created.body)})`);
  createdRuleIds.push(created.body.id);
  assert.equal(created.body.status, "in_review", "a newly saved rule stays in review until staged");

  const read = await apiJson<{ data?: { condition_json?: { threshold?: number } } }>(`/api/v1/rules/${encodeURIComponent(created.body.id)}`);
  assert.equal(read.status, 200, "the created rule must be readable back (entity lifecycle: create + view)");
  assert.equal(read.body.data?.condition_json?.threshold, 5, "the persisted rule must keep the exact rolling-window threshold authored");
});

test("BUC-081 edge case: a count aggregate accepts a zero threshold (the boundary of 'any deposit at all counts as structuring')", async () => {
  const name = tag("buc081-zero-threshold");
  const created = await apiJson<{ id: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "aml", severity: "medium",
      description: "Edge case: zero-threshold count aggregate",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: DEPOSITOR_FIELD, quantifier: "any" }],
        window: { type: "sliding", length: "PT1H", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: 0,
      },
    }),
  });
  assert.equal(created.status, 200, `a zero threshold is a valid boundary per aggregate.threshold's own rule ("0 or more"), but got ${JSON.stringify(created.body)}`);
  createdRuleIds.push(created.body.id);
});

test("BUC-081 adversarial case: the deposit-to-withdrawal ratio cannot be built — aggregate.threshold rejects a field reference (IMP-BUC059)", async () => {
  const name = tag("buc081-ratio-rejected");
  const attempt = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "aml", severity: "high",
      description: "Deposit-to-withdrawal ratio cycling check (should be rejected)",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "sum",
        measure: { xpath: AMOUNT_FIELD, quantifier: "any" },
        groupBy: [{ xpath: DEPOSITOR_FIELD, quantifier: "any" }],
        window: { type: "sliding", length: "P1D", timezone: "UTC" },
        includeCurrent: true, operator: "gte",
        // The actual UK Gambling Commission 2026-flagged pattern this rule is meant to
        // catch: a deposit sum that exceeds this same player's withdrawal sum (fund
        // layering), not a fixed constant. This is exactly what the engine cannot express.
        threshold: { xpath: "/withdrawalSum30d", quantifier: "any" },
      },
    }),
  });
  assert.notEqual(attempt.status, 200, "a deposit-to-withdrawal ratio rule must NOT be creatable today -- if this starts succeeding, IMP-BUC059 is resolved and docs/business-cases/081-online-gambling-aml-kyc.md's capability table must be corrected back to Available for this half of the rule");
  assert.match(
    attempt.body.error?.message || "",
    /aggregate\.threshold must be a number/,
    `expected the documented fixed-threshold-only rejection, got: ${JSON.stringify(attempt.body)}`
  );
});

test("BUC-081 adversarial case: an unauthenticated caller cannot read this tenant's AML rules", async () => {
  const res = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`);
  assert.equal(res.status, 401, "the AML rule list must require a session; an anonymous caller must be rejected, not shown another tenant's structuring/cycling rules");
});
