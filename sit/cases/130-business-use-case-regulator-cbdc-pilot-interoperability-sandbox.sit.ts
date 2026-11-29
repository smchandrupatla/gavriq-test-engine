// Business case 102 (docs/business-cases/drafts/102-cbdc-pilot-interoperability-sandbox.md): a central
// bank's wholesale CBDC pilot team registers the pilot's settlement-instruction message format
// once, and a participating institution's test instruction is checked against that format before
// any real-value settlement phase -- catching a non-conformant instruction in rehearsal, never
// during a live settlement window with real tokenised value at risk.
//
// Scope, per the case's own "What Sand Bench does not do here" section:
//   IN scope (asserted here): Message Designer's compute-only schema-workbench validate route
//   used as the settlement-instruction structural check this case's workflow step 1 and 3
//   describe, exercised realistic + edge + adversarial.
//   OUT of scope (NOT asserted here): a distributed-ledger/shared-platform atomic-settlement
//   simulation (the case's own capability table already marks this "Planned"); a live go/no-go
//   decision to advance a pilot phase.
//
// Pattern: plain API-only SIT case (sit/cases/30-api-round-trip.sit.ts's style), matching
// sit/cases/129-*'s approach for the sibling regulator business case 101 in this same domain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

type SchemaDraft = {
  name: string;
  format: "json";
  root: string;
  tree: { name: string; kind: "group"; children: Array<{ name: string; type: string; required: boolean }> };
};
type ValidateResult = { ok: boolean; engine: string; errors: string[] };

/** The pilot's working-draft settlement-instruction message: which participant, how much, in
 *  which currency, and which settlement window -- stands in for a wholesale CBDC pilot's
 *  settlement-instruction message as it evolves across pilot phases. */
function settlementInstructionDraft(): SchemaDraft {
  return {
    name: "SIT CBDC pilot settlement instruction",
    format: "json",
    root: "Document",
    tree: {
      name: "Document",
      kind: "group",
      children: [
        { name: "participantId", type: "string", required: true },
        { name: "settlementWindowId", type: "string", required: true },
        { name: "currency", type: "string", required: true },
        { name: "amount", type: "decimal", required: true },
      ],
    },
  };
}

test("BUC102 a participant's test settlement instruction conforms to the pilot's registered message format", async () => {
  const draft = settlementInstructionDraft();
  const validInstruction = JSON.stringify({ participantId: "PARTICIPANT-01", settlementWindowId: "WIN-2026-11-24-01", currency: "XTC", amount: 250000 });
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: validInstruction }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, true, `a well-formed test instruction must validate: ${JSON.stringify(result.body.data.errors)}`);
});

test("BUC102 edge: a test settlement instruction for the pilot's smallest allowed amount (zero, a real boundary value) still conforms structurally", async () => {
  // Zero is a legitimate boundary amount for a test instruction that exercises the pilot's own
  // settlement-window logic without moving value -- structural validation must not treat
  // "present and zero" as "missing"; a real minimum-value business rule belongs in Rule Bench
  // (amount_gte), not in this structural check.
  const draft = settlementInstructionDraft();
  const boundaryInstruction = JSON.stringify({ participantId: "PARTICIPANT-01", settlementWindowId: "WIN-2026-11-24-01", currency: "XTC", amount: 0 });
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: boundaryInstruction }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, true, `a present-but-zero amount must still validate structurally: ${JSON.stringify(result.body.data.errors)}`);
});

test("BUC102 adversarial: a test settlement instruction missing the mandatory currency field fails structural validation before any real-value phase", async () => {
  const draft = settlementInstructionDraft();
  const malformedInstruction = JSON.stringify({ participantId: "PARTICIPANT-01", settlementWindowId: "WIN-2026-11-24-01", amount: 250000 }); // no currency
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: malformedInstruction }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, false, "an instruction missing a mandatory field must be rejected, not silently accepted");
  assert.ok(result.body.data.errors.length > 0, "a rejected instruction must carry at least one explaining error, for the participant's rehearsal evidence pack");
});
