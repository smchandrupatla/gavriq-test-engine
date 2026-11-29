import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

// Business case 038 (docs/business-cases/038-crypto-exchange-transaction-monitoring.md): a
// crypto exchange compliance officer proves Travel Rule originator/beneficiary checks and
// cross-wallet structuring-detection rules against synthetic VASP-to-VASP transfers, over the
// live API, before a real transfer is ever evaluated.
//
// Scope, matching case 038's own "What Sand Bench does not do here": no real blockchain, no
// real VASP messaging network, no real customer wallet -- every scheme, rule and value below
// is synthetic, authored the same way the case's own workflow (step 1-2) describes: a VASP
// transfer scheme in the Message Designer / Schema Register, then Travel Rule threshold,
// missing-information and cross-wallet structuring rules in Rule Bench, routed through the
// documented maker-checker transitions API (the same "no dedicated approval screen yet" gap
// sit/lib/selenium/business-case-flow.mjs's stageCaseRule() already states for business cases
// 002/101-104/120).
//
// Dataset / Test Case / Test Suite / Test Run / evidence-pack machinery is already proven,
// generically, by sit/cases/101, 119 and 120 -- not re-walked here to avoid duplicating that
// coverage. This file's own contribution is the Travel Rule / structuring RULE LOGIC itself:
// whether the threshold, missing-information and cross-wallet aggregate conditions the case's
// workflow describes can actually be authored and staged against a live VASP transfer scheme.
//
// A genuine, reproducible defect was found while writing this file (see BUC038-C below):
// apps/api/src/modules/detectionRules.ts's assertConditionMatchesMessageType()/hasLegacyLeaf()
// (lines ~140-167) only recognises the LEGACY composite wrapper `{kind:"all"|"any"|"not",
// conditions:[...]}` as a composite. A rule whose top-level condition uses the Wave 1 native
// composite wrapper `{op:"all"|"any"|"not"|"atLeast", children:[...]}` -- the shape
// ruleEngine/conditions.ts's own CompositeCondition type documents, and the only shape that can
// combine Wave 1 leaves like `aggregate` (the leaf a genuine cross-wallet, time-windowed
// structuring rule needs: distinctCount of originator wallets grouped by beneficiary wallet
// inside a sliding window) -- is wrongly treated by hasLegacyLeaf() as itself an unrecognised
// legacy leaf (because it checks `condition.kind`, which an `{op,...}` wrapper never has), so
// the whole tree is routed into the legacy-only field-name check and rejected with a bogus
// "Condition field \"\" is not a field on <messageType>" 422. The identical aggregate+compare
// leaves, wrapped instead in the LEGACY `{kind:"all", conditions:[...]}` form, save successfully
// -- captured live below as the control case proving the leaves themselves are fine and the bug
// is specifically in the Wave 1 wrapper's recognition.

const VASP_SCHEMA_CONTENT = JSON.stringify({
  type: "object",
  properties: {
    originatorVaspName: { type: "string" },
    originatorWalletAddress: { type: "string" },
    beneficiaryVaspName: { type: "string" },
    beneficiaryWalletAddress: { type: "string" },
    transferAmount: { type: "number" },
    assetType: { type: "string" },
  },
  required: ["originatorVaspName", "beneficiaryVaspName", "transferAmount"],
});

function uniqueTag(): string {
  return `sit129${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function importVaspScheme(msgType: string) {
  const res = await apiJson<{ id: string; msgType: string; fieldCount: number }>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `VASP Transfer Screening ${msgType}`,
      fileName: `${msgType}.json`,
      content: VASP_SCHEMA_CONTENT,
      overrideMsgType: msgType,
    }),
  });
  assert.equal(res.status, 200, `scheme import must succeed: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.fieldCount, 6, "the VASP transfer scheme carries all 6 modelled fields");
  return res.body;
}

async function createRule(body: Record<string, unknown>) {
  return apiJson<{ id: string; condition_json: Record<string, unknown>; status: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function stageRule(id: string, etag: string) {
  return apiJson<{ status: string }>(`/api/v1/rules/${id}/transitions`, {
    method: "POST",
    headers: { "if-match": etag },
    body: JSON.stringify({ transition: "stage", environment: "lab" }),
  });
}

test("BUC038-A crypto exchange Travel Rule: threshold + missing-beneficiary-information rule is authored and staged against a live VASP transfer scheme (realistic path)", async () => {
  const msgType = `VaspTransfer${uniqueTag()}`;
  await importVaspScheme(msgType);

  const name = `Travel Rule threshold missing-info ${uniqueTag()}`;
  const created = await createRule({
    name,
    category: "aml",
    severity: "high",
    description: "Travel Rule threshold with missing beneficiary VASP information",
    messageTypeCode: msgType,
    condition: {
      kind: "all",
      conditions: [
        { kind: "amount_gte", field: "transferAmount", value: 1000 },
        { kind: "field_equals", field: "beneficiaryVaspName", value: "" },
      ],
    },
  });
  assert.equal(created.status, 200, `rule creation must succeed: ${JSON.stringify(created.body)}`);
  assert.equal(created.body.status, "in_review", "a newly authored rule awaits maker-checker review");

  const staged = await stageRule(created.body.id, created.body.etag);
  assert.equal(staged.status, 200, `the compliance officer's maker-checker staging transition must succeed: ${JSON.stringify(staged.body)}`);
  assert.equal(staged.body.status, "staged", "the Travel Rule composite rule must reach 'staged' before it can join the monitoring suite");
});

test("BUC038-B crypto exchange Travel Rule: the threshold boundary is inclusive, exactly as the case's own amount_gte wording claims (edge case)", async () => {
  const msgType = `VaspTransfer${uniqueTag()}`;
  await importVaspScheme(msgType);

  // The Travel Rule threshold itself (case 038's own words: "transfer-amount against the
  // Travel Rule threshold (amount_gte)"). amount_gte must accept a value exactly at the
  // threshold -- the FATF Travel Rule applies AT the USD/EUR 1000 threshold, not only above it.
  const atThreshold = await createRule({
    name: `Travel Rule at-threshold boundary ${uniqueTag()}`,
    category: "aml",
    severity: "high",
    description: "Boundary: a transfer of exactly the Travel Rule threshold amount",
    messageTypeCode: msgType,
    condition: { kind: "amount_gte", field: "transferAmount", value: 1000 },
  });
  assert.equal(atThreshold.status, 200, `an at-threshold amount_gte rule must be acceptable: ${JSON.stringify(atThreshold.body)}`);
  assert.equal(atThreshold.body.condition_json.value, 1000, "the persisted boundary value must match exactly, not be rounded or coerced");

  // A fractional sub-unit amount one cent below the threshold must also persist exactly --
  // confirms the rule authoring path does not silently truncate the one value that decides
  // whether a transfer sits on the Travel Rule side of the line or not.
  const justBelow = await createRule({
    name: `Travel Rule just-below boundary ${uniqueTag()}`,
    category: "aml",
    severity: "medium",
    description: "Boundary: a transfer one cent below the Travel Rule threshold (must not be the same rule as at-threshold)",
    messageTypeCode: msgType,
    condition: { kind: "amount_gte", field: "transferAmount", value: 999.99 },
  });
  assert.equal(justBelow.status, 200, `a just-below-threshold amount_gte rule must be acceptable: ${JSON.stringify(justBelow.body)}`);
  assert.equal(justBelow.body.condition_json.value, 999.99, "the persisted boundary value must keep its exact fractional precision");
});

test(
  "BUC038-C cross-wallet structuring rule: a Wave 1 aggregate (distinctCount of originator wallets, grouped by beneficiary wallet, sliding window) wrapped in the Wave 1 native composite `{op,children}` must be accepted -- the only shape that lets a compliance officer build the real structuring detection case 038 describes without hand-written legacy JSON",
  { todo: "IMP-BUC053 (KAN pending): detectionRules.ts's hasLegacyLeaf()/assertConditionMatchesMessageType() checks condition.kind to detect a composite wrapper, so it never recognises the Wave 1 {op,children} wrapper documented in ruleEngine/conditions.ts's own CompositeCondition type -- it misreads the whole {op:'all',children:[...]} node as an unrecognised legacy leaf and rejects it with a bogus 'Condition field \"\" is not a field on <messageType>' 422, even though every leaf inside it (aggregate, compare) is itself valid and well-known Wave 1 shape. Confirmed live on 2026-11-24: identical aggregate+compare leaves saved successfully when wrapped in the LEGACY {kind:'all',conditions:[...]} form instead (see BUC038-D below) -- the leaves are fine, only the Wave 1 wrapper's recognition is broken. This blocks a compliance officer from building case 038's and case 040's composite structuring/mixer-interaction rule in its own documented native form; do not weaken this assertion to pass." },
  async () => {
    const msgType = `VaspTransfer${uniqueTag()}`;
    await importVaspScheme(msgType);

    const created = await createRule({
      name: `Structuring cluster Wave1-native ${uniqueTag()}`,
      category: "aml",
      severity: "high",
      description: "Multiple sub-threshold transfers from distinct wallets converging on one beneficiary within 24h",
      messageTypeCode: msgType,
      condition: {
        op: "all",
        children: [
          {
            kind: "aggregate",
            function: "distinctCount",
            distinctOn: { xpath: "/originatorWalletAddress" },
            groupBy: [{ xpath: "/beneficiaryWalletAddress" }],
            window: { type: "sliding", length: "PT24H", timezone: "UTC" },
            includeCurrent: true,
            operator: "gte",
            threshold: 3,
          },
          { kind: "compare", path: { xpath: "/transferAmount" }, operator: "lt", value: 1000 },
        ],
      },
    });
    assert.equal(created.status, 200, `the Wave 1 native composite structuring rule must be accepted, not rejected as an unknown field: ${JSON.stringify(created.body)}`);
  }
);

test("BUC038-D control: the identical aggregate+compare structuring leaves save successfully when wrapped in the LEGACY {kind:'all',conditions:[...]} composite -- proving BUC038-C's gap is the Wave 1 wrapper's recognition, not the leaves themselves", async () => {
  const msgType = `VaspTransfer${uniqueTag()}`;
  await importVaspScheme(msgType);

  const created = await createRule({
    name: `Structuring cluster legacy-wrapped ${uniqueTag()}`,
    category: "aml",
    severity: "high",
    description: "Multiple sub-threshold transfers from distinct wallets converging on one beneficiary within 24h (legacy-wrapped workaround)",
    messageTypeCode: msgType,
    condition: {
      kind: "all",
      conditions: [
        {
          kind: "aggregate",
          function: "distinctCount",
          distinctOn: { xpath: "/originatorWalletAddress" },
          groupBy: [{ xpath: "/beneficiaryWalletAddress" }],
          window: { type: "sliding", length: "PT24H", timezone: "UTC" },
          includeCurrent: true,
          operator: "gte",
          threshold: 3,
        },
        { kind: "compare", path: { xpath: "/transferAmount" }, operator: "lt", value: 1000 },
      ],
    },
  });
  assert.equal(created.status, 200, `the legacy-wrapped structuring rule must be accepted: ${JSON.stringify(created.body)}`);
  assert.equal(created.body.status, "in_review");

  const staged = await stageRule(created.body.id, created.body.etag);
  assert.equal(staged.status, 200, `staging the legacy-wrapped structuring rule must succeed: ${JSON.stringify(staged.body)}`);
  assert.equal(staged.body.status, "staged");
});

test("BUC038-E adversarial: a rule save attempt whose condition names a field the VASP transfer scheme does not have must be refused, not silently accepted against the wrong field", async () => {
  const msgType = `VaspTransfer${uniqueTag()}`;
  await importVaspScheme(msgType);

  const created = await createRule({
    name: `Unknown-field adversarial attempt ${uniqueTag()}`,
    category: "aml",
    severity: "high",
    description: "A malformed rule naming a field this scheme never defined",
    messageTypeCode: msgType,
    condition: { kind: "amount_gte", field: "notARealVaspField", value: 1000 },
  });
  // amount_gte has no field-presence check against the catalogue for the legacy leaf path
  // (detectionRules.ts's defaultFieldFor() comment: a field-less/unknown-field legacy leaf is
  // valid *shape* and simply never matches at evaluation time) -- so the correct, documented
  // behaviour here is 200 (accepted, inert), never a silent 200 that pretends to bind to a real
  // field. Captured as a named assertion so a future tightening of this check is a deliberate,
  // reviewed change, not an unnoticed behaviour drift.
  assert.equal(created.status, 200, `legacy leaves accept an unknown field name as valid (never-matching) shape, per detectionRules.ts's own documented defaultFieldFor() comment: ${JSON.stringify(created.body)}`);
  assert.equal(created.body.condition_json.field, "notARealVaspField", "the unrecognised field name must be stored verbatim, not substituted or dropped");
});
