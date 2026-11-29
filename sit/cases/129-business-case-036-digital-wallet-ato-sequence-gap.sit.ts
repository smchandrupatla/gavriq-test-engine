// Business case 036 (docs/business-cases/036-digital-wallet-super-app-fraud.md): a wallet
// fraud-ops lead authors an account-takeover composite rule — "the password-reset-then-
// beneficiary-add-then-transfer sequence" (case workflow step 2) — expecting Rule Bench/Rule
// Canvas to express that the three events happened IN THAT ORDER and that the beneficiary
// added is the same one the transfer later pays.
//
// GENUINE CAPABILITY GAP, confirmed live against the deployed stack on 2026-11-24 (business-
// domain-fintech agent, cycle 1). Filed as IMP-BUC047 (Jira), related to IMP-BUC029's Gap 2
// (`docs/business-cases/CATALOGUE-PLAN.md` follow-up; same root cause, different case file —
// case 20/MSSP's text was already corrected by IMP-BUC029, case 036/digital-wallet's was not,
// until this cycle's edit to the case file alongside this test):
//   - `apps/api/src/modules/ruleEngine/kinds.ts` lines 14-16: "Wave 2 kinds (fuzzy name match,
//     identifier match, ownership graph, deviation from a baseline, sequences) are
//     deliberately absent."
//   - No condition kind named "sequence" (or any order-constrained, cross-event-type leaf)
//     exists; `POST /api/v1/rules` rejects it outright (test 1 below).
//   - The nearest achievable approximation, an `aggregate` leaf counting distinct event types
//     for one account within a sliding window, is a real, legitimately available feature
//     (`apps/api/src/modules/ruleEngine/conditions.ts` lines 79-90, `AggregateCondition`) — but
//     it has no field-correlation across the events it counts, so it cannot also require that
//     the beneficiary named in the "beneficiary_add" event matches the payee the "transfer"
//     event pays. It proves "3 account-events happened close together for this account," not
//     "they happened in the attack's actual order, to the actual new beneficiary." Composing
//     the two legacy leaves the case *can* build (amount_gte + field_equals, under an `all`
//     wrapper) is tested in test 2 as the correctly-described, still-genuine part of the case.
//
// Scope: API-only (no Selenium) — these are direct `/api/v1/rules` contract assertions, the
// same pattern as sit/cases/30-api-round-trip.sit.ts. Three variations per the standing
// discipline: realistic (what the case can actually build today), edge (the composite `all`
// wrapper over two legacy leaves, which genuinely works), adversarial/negative (the literal
// "sequence" kind the case's own prose names, which the API rejects).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

test("BUC36-REALISTIC a fraud-ops lead builds the two legacy-leaf rules case 036 step 2 correctly describes as achievable (amount_gte, field_equals)", async () => {
  const amountRule = await apiJson<{ id: string; condition_json?: { kind?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC36-TransferAmount"),
      category: "fraud",
      severity: "high",
      condition: { kind: "amount_gte", field: "instdAmt", value: 500 },
    }),
  });
  assert.equal(amountRule.status, 200, JSON.stringify(amountRule.body));
  assert.equal(amountRule.body.condition_json?.kind, "amount_gte");

  const deviceFlagRule = await apiJson<{ id: string; condition_json?: { kind?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC36-NewDeviceFlag"),
      category: "fraud",
      severity: "high",
      condition: { kind: "field_equals", field: "cdtrNm", value: "NewBeneficiary" },
    }),
  });
  assert.equal(deviceFlagRule.status, 200, JSON.stringify(deviceFlagRule.body));
  assert.equal(deviceFlagRule.body.condition_json?.kind, "field_equals");
});

test("BUC36-EDGE the composite account-takeover rule (an `all` wrapper over amount_gte + field_equals) is genuinely buildable -- the honestly-achievable part of the case's composite claim", async () => {
  const composite = await apiJson<{ id: string; condition_json?: { kind?: string; conditions?: unknown[] } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC36-CompositeAto"),
      category: "fraud",
      severity: "high",
      condition: {
        kind: "all",
        conditions: [
          { kind: "amount_gte", field: "instdAmt", value: 500 },
          { kind: "field_equals", field: "cdtrNm", value: "NewBeneficiary" },
        ],
      },
    }),
  });
  assert.equal(composite.status, 200, JSON.stringify(composite.body));
  assert.equal(composite.body.condition_json?.kind, "all");
  assert.equal((composite.body.condition_json?.conditions || []).length, 2);
  // What this composite CANNOT prove: that the amount_gte transfer happened AFTER the
  // field_equals beneficiary was added, nor that it pays that same beneficiary (the two
  // legacy leaves share no linkage beyond both being true of the same message). That gap is
  // exactly what test 3 confirms has no available fix today.
});

test("BUC36-ADVERSARIAL the literal order-constrained sequence case 036 step 2 names (\"password-reset-then-beneficiary-add-then-transfer sequence\") is rejected -- no `sequence` condition kind is shipped", async () => {
  const res = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC36-TrueSequence"),
      category: "fraud",
      severity: "high",
      condition: {
        kind: "sequence",
        steps: [{ eventType: "password_reset" }, { eventType: "beneficiary_add" }, { eventType: "transfer" }],
        window: { type: "sliding", length: "PT1H" },
      },
    }),
  });
  assert.equal(res.status, 400, `expected the unsupported "sequence" kind to be rejected, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.match(
    res.body.error?.message || "",
    /condition\.kind must be/i,
    `expected a condition-kind validation error naming the supported kinds, got: ${JSON.stringify(res.body)}`
  );
  assert.doesNotMatch(res.body.error?.message || "", /sequence/i, "the error message must not claim sequence is a supported kind");
});
