import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

// Capital-markets business-domain agent (slug: capital-markets), cycle 2026-11-24.
// Business cases 003 (securities settlement), 013 (trade surveillance), 100 (CSD settlement)
// -- Message Designer scheme import, Rule Bench rule authoring and maker-checker, confirmed
// live against the deployed stack, not inferred from source.
//
// Three scenarios, each with its realistic path, an edge case and an adversarial/negative
// case, per AGENTS.md's "test variations, not one happy path" rule:
//   A. Scheme import (Message Designer / POST /api/v1/message-types) -- IMP-BUC031.
//   B. Rule category taxonomy (Rule Bench / POST /api/v1/rules) -- IMP-BUC039.
//   C. Maker-checker sign-off on rule activation -- confirmed working (not a defect; kept as a
//      permanent regression guard, same as case 013's own sit/cases/112-*.sit.ts BUC13 step 3).
//
// Registration: node scripts/test-engine/sync-sit-registration.mjs (per AGENTS.md "Test Engine
// registration and use-case completeness").

type MessageType = { id: string; code: string; fields: Array<{ id: string; label: string }> };
type Rule = { id: string; category: string; status: string; etag: string };

function tradeFields() {
  return [
    { id: "instrumentId", label: "Instrument ID", type: "text" },
    { id: "price", label: "Execution Price", type: "number" },
    { id: "volume", label: "Volume", type: "number" },
    { id: "counterpartyId", label: "Counterparty ID", type: "text" },
    { id: "tradeTimestamp", label: "Trade Timestamp", type: "text" },
    { id: "venue", label: "Venue", type: "text" },
  ];
}

// --- A. Scheme import (Message Designer) ---------------------------------------------------

test("BUC-CM-A1 (happy path) a correctly-shaped field list (id/xpath) registers a trade-surveillance message scheme", async () => {
  const code = correlationId("CM.TRADE.A1").toUpperCase().replace(/[^A-Z0-9.-]/g, ".");
  const res = await apiJson<MessageType>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({ code, name: "SIT trade surveillance message (happy path)", familyCode: "custom", version: "1", format: "json", fields: tradeFields() }),
  });
  assert.equal(res.status, 200, `scheme registration should succeed with a correctly-shaped field list: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.fields.length, 6, "all six trade fields should be registered");
});

test("BUC-CM-A2 (edge case) an empty field list is cleanly rejected with a validation error, not a 500", async () => {
  const code = correlationId("CM.TRADE.A2").toUpperCase().replace(/[^A-Z0-9.-]/g, ".");
  const res = await apiJson("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({ code, name: "SIT empty-field scheme", familyCode: "custom", version: "1", format: "json", fields: [] }),
  });
  assert.ok(res.status >= 400 && res.status < 500, `an empty field list must be a clean client error, got ${res.status}: ${JSON.stringify(res.body)}`);
});

// IMP-BUC031: genuine, confirmed defect. A field list shaped with an XSD's own attribute names
// (`name`/`path`) instead of this API's `id`/`xpath` -- a plausible real mistake for a settlement
// ops lead pasting straight out of an ISO 20022 XSD, per business cases 003/100's workflow step 1
// -- 500s with no detail instead of a clean validation error. This assertion documents the
// *desired* behaviour (a 4xx), so it fails today against the real defect; that failing run is the
// registered Defect Report, per AGENTS.md's "Defect resolution lifecycle" intake step.
test("BUC-CM-A3 (adversarial/negative, IMP-BUC031) a field list missing `id` (XSD-style name/path keys) must be a clean validation error, not an unhandled 500", async () => {
  const code = correlationId("CM.TRADE.A3").toUpperCase().replace(/[^A-Z0-9.-]/g, ".");
  const res = await apiJson("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code,
      name: "SIT malformed-field scheme (XSD-shaped keys)",
      familyCode: "custom",
      version: "1",
      format: "json",
      fields: [{ name: "instrumentId", path: "instrumentId", type: "string", label: "Instrument ID" }],
    }),
  });
  assert.ok(
    res.status >= 400 && res.status < 500,
    `IMP-BUC031: a field list missing its 'id' key must return a clean 4xx validation error naming the problem, ` +
    `not an unhandled 500 -- got ${res.status}: ${JSON.stringify(res.body)}. See apps/api/src/modules/catalogue.ts:276-295 ` +
    `(message_fields.field_key is NOT NULL with no pre-check) and apps/api/src/modules/app.ts:924-946.`
  );
});

// --- B. Rule category taxonomy ---------------------------------------------------------------

test("BUC-CM-B1 (happy path) a settlement/surveillance rule saves under the only honest-enough workaround category available today", async () => {
  const name = correlationId("CM013 Workaround Category Rule");
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: 1000000 } }),
  });
  assert.equal(res.status, 200, `rule creation should succeed with an accepted category: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.category, "fraud");
});

test("BUC-CM-B2 (edge case) every one of the three accepted categories (sanctions, fraud, aml) is independently accepted", async () => {
  for (const category of ["sanctions", "fraud", "aml"] as const) {
    const name = correlationId(`CM013 Category ${category}`);
    const res = await apiJson<Rule>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({ name, category, severity: "medium", condition: { kind: "amount_gte", field: "instdAmt", value: 500000 } }),
    });
    assert.equal(res.status, 200, `category "${category}" should be accepted: ${JSON.stringify(res.body)}`);
  }
});

// IMP-BUC039: genuine, confirmed gap. None of business cases 003/013/031-035/100's own rules are
// honestly "sanctions", "fraud" or "aml" -- a settlement-date check, a market-abuse surveillance
// rule, a NAV-tolerance breach, a margin-call/novation-match check, a collateral-concentration
// limit and a best-execution slippage check are all capital-markets *controls*, not any of those
// three AML/payments-fraud categories. This documents the desired behaviour (an honest category
// is accepted) and fails today against the real gap, per the same intake-step discipline as A3.
test("BUC-CM-B3 (adversarial/negative, IMP-BUC039) a rule category that honestly names a capital-markets control (e.g. market_abuse) should be accepted, not rejected", async () => {
  const name = correlationId("CM013 Honest Category Rule");
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "market_abuse", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: 1000000 } }),
  });
  assert.equal(
    res.status,
    200,
    `IMP-BUC039: a capital-markets-appropriate category ("market_abuse") should be accepted once the taxonomy is ` +
    `widened -- got ${res.status}: ${JSON.stringify(res.body)}. See apps/api/src/modules/detectionRules.ts:19,104.`
  );
});

// --- C. Maker-checker (confirmed working -- permanent regression guard) ---------------------

test("BUC-CM-C1 (realistic path + negative case) maker-checker: a rule's own author cannot promote it, confirmed live", async () => {
  const name = correlationId("CM013 MakerChecker Rule");
  const created = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: 1000000 } }),
  });
  assert.equal(created.status, 200, `setup: rule must be created: ${JSON.stringify(created.body)}`);
  const staged = await apiJson<Rule>(`/api/v1/rules/${created.body.id}/transitions`, {
    method: "POST",
    headers: { "if-match": created.body.etag },
    body: JSON.stringify({ transition: "stage", environment: "lab" }),
  });
  assert.equal(staged.status, 200, `setup: rule must stage: ${JSON.stringify(staged.body)}`);
  assert.equal(staged.body.status, "staged");

  const selfPromote = await apiJson(`/api/v1/rules/${created.body.id}/transitions`, {
    method: "POST",
    headers: { "if-match": staged.body.etag },
    body: JSON.stringify({ transition: "activate", reason: "self-approval attempt (SIT negative case)" }),
  });
  assert.ok(selfPromote.status >= 400, `maker-checker must refuse the author's own promotion attempt, got ${selfPromote.status}: ${JSON.stringify(selfPromote.body)}`);
  assert.match(JSON.stringify(selfPromote.body), /maker-checker/i, JSON.stringify(selfPromote.body));
});

test("BUC-CM-C2 (edge case) a promote attempt with no comment/reason is refused even before the maker-checker check runs", async () => {
  const name = correlationId("CM013 NoReason Rule");
  const created = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: 1000000 } }),
  });
  assert.equal(created.status, 200, `setup: rule must be created: ${JSON.stringify(created.body)}`);
  const staged = await apiJson<Rule>(`/api/v1/rules/${created.body.id}/transitions`, {
    method: "POST",
    headers: { "if-match": created.body.etag },
    body: JSON.stringify({ transition: "stage", environment: "lab" }),
  });
  assert.equal(staged.status, 200, `setup: rule must stage: ${JSON.stringify(staged.body)}`);

  const noReason = await apiJson(`/api/v1/rules/${created.body.id}/transitions`, {
    method: "POST",
    headers: { "if-match": staged.body.etag },
    body: JSON.stringify({ transition: "activate" }),
  });
  assert.ok(noReason.status >= 400, `a publish with no comment must be refused, got ${noReason.status}: ${JSON.stringify(noReason.body)}`);
  assert.match(JSON.stringify(noReason.body), /comment/i, JSON.stringify(noReason.body));
});
