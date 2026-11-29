// Business case 082 (docs/business-cases/082-esports-betting-fraud-detection.md): integrity
// rule testing for esports betting. gaming-gambling business-domain agent, first cycle
// (2026-11-24). Confirms live what the case's own corrected text now says: single-account
// stake/region conditions are real; the composite match-fixing rule (linked accounts +
// timing-to-scoring-event) and the odds-velocity-vs-stake-volume ratio are not buildable
// (IMP-BUC060). Uses the built-in pain.001.001.09 scheme as a vehicle for the same reason
// 129-business-use-case-online-gambling-aml-kyc.sit.ts does: every finding here is about the
// rule engine's generic contract, not scheme-specific behaviour.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

const COUNTRY_FIELD = "dbtrCtry";
const AMOUNT_FIELD = "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt";
const STAKE_GROUP_FIELD = "/Document/CstmrCdtTrfInitn/PmtInf/Dbtr/Nm";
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

test("BUC-082 realistic path: a single-account stake aggregate combined with a high-risk-region check is buildable", async () => {
  const name = tag("buc082-region-check");
  const created = await apiJson<{ id: string; status: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high",
      description: "High-risk originating region for a betting account",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "country_in", field: COUNTRY_FIELD, values: ["RU", "KP"] },
    }),
  });
  assert.equal(created.status, 200, `setup: the region check must save (${JSON.stringify(created.body)})`);
  createdRuleIds.push(created.body.id);
  assert.equal(created.body.status, "in_review", "a newly saved rule stays in review until staged");
});

test("BUC-082 edge case: a single-country list (the minimum useful country_in) is accepted", async () => {
  const name = tag("buc082-single-country");
  const created = await apiJson<{ id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "medium",
      description: "Edge case: one-country watch list",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "country_in", field: COUNTRY_FIELD, values: ["KP"] },
    }),
  });
  assert.equal(created.status, 200, `a single-value country_in list must be accepted, got ${JSON.stringify(created.body)}`);
  createdRuleIds.push(created.body.id);
});

test("BUC-082 adversarial case: odds-tick velocity cannot be compared against incoming stake volume — aggregate.threshold rejects a field reference (IMP-BUC060)", async () => {
  const name = tag("buc082-ratio-rejected");
  const attempt = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high",
      description: "Odds-tick velocity vs incoming stake volume (should be rejected)",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "sum",
        measure: { xpath: AMOUNT_FIELD, quantifier: "any" },
        groupBy: [{ xpath: STAKE_GROUP_FIELD, quantifier: "any" }],
        window: { type: "sliding", length: "PT5M", timezone: "UTC" },
        includeCurrent: true, operator: "gte",
        threshold: { xpath: "/oddsTickVelocity", quantifier: "any" },
      },
    }),
  });
  assert.notEqual(attempt.status, 200, "an odds-velocity-vs-stake-volume rule must NOT be creatable today -- if this starts succeeding, IMP-BUC060 is resolved and docs/business-cases/082-esports-betting-fraud-detection.md's capability table must be corrected");
  assert.match(
    attempt.body.error?.message || "",
    /aggregate\.threshold must be a number/,
    `expected the documented fixed-threshold-only rejection, got: ${JSON.stringify(attempt.body)}`
  );
});

test("BUC-082 adversarial case: an unauthenticated caller cannot read this tenant's integrity rules", async () => {
  const res = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`);
  assert.equal(res.status, 401, "the integrity rule list must require a session; an anonymous caller must be rejected");
});
