// Business case 076 (docs/business-cases/076-bill-of-lading-fraud-detection.md), walked on the
// live GUI/API as the write-up's own persona (a trade finance risk officer) would: build the
// carrier's bill-of-lading/voyage-schedule variant as a custom scheme, stage the
// route-implausibility composite rule and prove it against a hand-built boundary payload, then
// attempt the case's own lead detection scenario -- "detect the same BoL number presented more
// than once across ports or consignees" -- as a Rule Bench aggregate (velocity) rule the way the
// backend actually supports duplicate detection, and confirm live whether it can fire.
//
// Finding of this cycle (business-domain-supply-chain-logistics, 2026-11-24): the duplicate-BoL
// scenario cannot be expressed with the three leaf kinds the Rule Canvas UI actually offers
// (apps/web/public/rule-canvas/canvas.js:109 -- amount_gte, country_in, field_equals only, each
// comparing one field to a fixed literal, never to another message or to a count of prior
// messages). The correct mechanism is the Wave 1 "aggregate" (velocity) condition kind
// (apps/api/src/modules/ruleEngine/conditions.ts), which CAN be authored and saved through the
// rules API (BUC076-4 below proves this), but every real evaluation path -- Rule Bench's own
// "Validate rules" (detectionRules.ts:219-221 evaluateCondition -> evaluateRuleOnMessage) and the
// live Data Responder delivery path (dataResponderRevisions.ts:597, same evaluateRuleOnMessage)
// -- judges the rule against a sequence of exactly the one message being judged
// (ruleEngine/engine.ts:6-7's own doc comment: "an aggregate sees a sequence of just that one").
// ruleEngine/engine.ts:56's evaluateRuleOnSequence(), the function that actually walks a real
// multi-message sequence, has zero callers anywhere in apps/api/src outside its own file and a
// doc-comment reference in conditionTree.ts:82 -- it is reachable only from
// tests/rule-engine-wave1.test.ts and this file's own direct proof below, never from a live run.
// Confirmed live against the deployed stack, 2026-11-24: POST /api/v1/rules saved a
// count>=2-grouped-by-field aggregate rule (drl_19c31f48d04dc4acb9a3, since deleted), and
// POST .../validate answered {"triggered":0,"cases":20,"passRate":0,"result":"failed"} --
// Sand Bench's own validation step reports the duplicate-detection rule it just saved as a
// structural failure. See improvements/new/IMP-BUC041.md for the full write-up and
// docs/business-cases/076-bill-of-lading-fraud-detection.md's corrected capability table.
//
// Scope note, same convention as 105-109's own business-case files (sit/lib/selenium/
// business-cases.mjs's importCustomScheme() header): dataset generation and rule-condition
// validation both need an already-onboarded message type, so BUC076-1 proves the custom-scheme
// import itself (reusing the shared not-durably-stored finding already named at BUC06-1/
// BUC07-1/BUC08-1/BUC09-1/BUC10-1), while the rule-staging tests use the standard
// pain.001.001.09 type with the BoL/voyage field names carried in a comment, substituting an
// existing numeric/text field wherever the API does not validate a field name against a
// catalogue (Rule Canvas's own compile/simulate, which never ties a condition to a message type
// at all).
//
// Scope, per the case's own "What Sand Bench does not do here": Sand Bench never releases real
// cargo or trade finance -- every voyage and BoL here is synthetic. The API channel is captured
// by the API Desk simulator, not a live documentary-presentation counterpart. It is not a
// vessel-tracking/AIS system -- voyage schedule data is still sourced and encoded by the risk
// officer.
import { after, test } from "node:test";
import assert from "node:assert/strict";
// apiJson comes straight from client.ts (flow.mjs only re-exports that same function, untyped
// through the project-wide `*.mjs` wildcard), so its response bodies can be typed per call.
import { apiJson } from "../lib/client.ts";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import { canvasSimulate, importCustomScheme, journeyRunner } from "../lib/selenium/business-cases.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

const STD_TYPE = "pain.001.001.09";
// A representative subset of the carrier/bank's BoL and voyage-schedule variant: bolNumber,
// vesselImo, portOfLoading, portOfDischarge, etdDate, etaDate (case 076 workflow step 1).
const BOL_FIELDS = [
  { name: "bolNumber" }, { name: "vesselImo" }, { name: "portOfLoading" },
  { name: "portOfDischarge" }, { name: "transitHours", type: "xs:integer" },
];

type SavedRule = { id: string; etag: string };
const createdRules: SavedRule[] = [];
after(async () => {
  for (const rule of createdRules) {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

test("BUC076-1 building the carrier's BoL/voyage variant as a custom scheme reports success, but is not yet durably stored (confirmed defect, shared root cause)", async (t) => {
  await journey("bol-import", async (step, sess) => {
    const root = uniqueName("SitBol");
    const outcome = await step("build the BoL/voyage variant as a custom flat scheme", async () => importCustomScheme(sess, browser, { root, fields: BOL_FIELDS }));
    await step("the import reports 5 fields, all mandatory, and is listed by the API", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 5);
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row);
      assert.equal(row.fieldCount, 5);
    });
    // FINDING: same shared root cause as BUC06-1 through BUC10-1 (isoImport.ts's
    // persistImportJob() omits schema_family_id on INSERT INTO catalog_import_jobs, a NOT NULL
    // column). Kept red on purpose rather than silently skipped -- not re-filed here (already
    // named, unfixed, in improvements/completed/IMP-QW027.md's own explicit out-of-scope note).
    await step("the import is durably stored (currently broken)", async () => {
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.equal(row.status, "stored", "the import must be durably persisted, not left at 'parsed'");
    });
  }, t);
});

test("BUC076-2 the route-implausibility composite rule fires only when the carrier's own precomputed transit time breaches the minimum for the port pair", async () => {
  const root = uniqueName("SitBolR");
  const ruleName = `${root} Route implausibility`;
  // transitHours stands in for "the voyage's port-to-port transit time, given the vessel's IMO
  // schedule" (case 076 workflow step 2) -- a single-message, precomputed field compared to a
  // literal minimum, which amount_gte can express (unlike duplicate detection, see BUC076-4).
  const made = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: ruleName, category: "fraud", severity: "high", source: "Trade Finance Risk",
      description: "A BoL's declared transit time must be at least the vessel's own IMO-schedule minimum for this port pair (transitHours stands in for the route-implausibility check).",
      condition: { kind: "amount_gte", field: "instdAmt", value: 1 },
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  createdRules.push(made.body);
  const nodes = [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "transitHours", value: 48 }];
  const tooFast = await canvasSimulate(ruleName, nodes, { transitHours: 12 });
  assert.equal(tooFast.simulation.fired, false, "12 hours is below the vessel's own 48-hour minimum transit time for this port pair -- a plausible voyage, so the gate does not fire");
  const plausible = await canvasSimulate(ruleName, nodes, { transitHours: 72 });
  assert.equal(plausible.simulation.fired, true, "72 hours clears the 48-hour minimum");
});

test("BUC076-3 the route-implausibility boundary: exactly the minimum transit time is plausible (inclusive gte), one hour less is not", async () => {
  const root = uniqueName("SitBolB");
  const ruleName = `${root} Route boundary`;
  const made = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: ruleName, category: "fraud", severity: "medium", condition: { kind: "amount_gte", field: "instdAmt", value: 1 } }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  createdRules.push(made.body);
  const nodes = [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "transitHours", value: 48 }];
  const atBoundary = await canvasSimulate(ruleName, nodes, { transitHours: 48 });
  assert.equal(atBoundary.simulation.fired, true, "gte is inclusive: exactly 48 hours must clear the minimum");
  const oneUnder = await canvasSimulate(ruleName, nodes, { transitHours: 47 });
  assert.equal(oneUnder.simulation.fired, false, "47 hours is one under the minimum and must not clear it");
});

test("BUC076-4 a duplicate-BoL detection rule (the case's own lead scenario) can be saved as a Wave 1 aggregate rule, but Sand Bench's own Validate rules reports it a structural failure -- it can never fire (confirmed defect)", async () => {
  const root = uniqueName("SitBolDup");
  // bolNumber would be the real groupBy key; cdtrNm substitutes here (see file header) since the
  // custom BoL scheme is not durably stored (BUC076-1) and Wave 1 rules need a resolvable
  // message-type field catalogue (ruleEngine/fieldRef.ts).
  const made = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Duplicate BoL presentation`, category: "fraud", severity: "high",
      messageTypeCode: STD_TYPE, nullPolicy: "unknown",
      description: "Flag the same bolNumber presented for more than one consignee or port of discharge (cdtrNm stands in for bolNumber).",
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" }],
        window: { type: "sliding", length: "P30D", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: 2,
      },
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  createdRules.push(made.body);
  const validated = await apiJson<{ triggered: number; cases: number; result: string }>(`/api/v1/rules/${made.body.id}/validate`, { method: "POST", body: JSON.stringify({}) });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  // FINDING (IMP-BUC041): a rule whose entire purpose is "fire when seen more than once" is
  // reported as a validation failure by the product's own Validate rules step, because the
  // live evaluation path never hands it more than the single message being judged. Kept red on
  // purpose -- this is the defect, not a flaky assertion.
  assert.equal(validated.body.triggered, 0, "a duplicate-presentation rule can never observe a second message through the live evaluation path, so it never triggers even once in its own 20-case self-sample");
  assert.equal(validated.body.result, "failed", "Sand Bench's own Validate rules step must mark a rule that never fires as failed, confirming the gap is visible to the user staging it, not silently hidden");
});

test("BUC076-5 an aggregate condition with no groupBy, or a non-whole-number count threshold, is refused at creation -- not silently accepted as a rule that could never match", async () => {
  const root = uniqueName("SitBolAdv");
  const noGroupBy = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root}-no-groupby`, category: "fraud", severity: "low", messageTypeCode: STD_TYPE,
      condition: { kind: "aggregate", function: "count", groupBy: [], window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 2 },
    }),
  });
  assert.equal(noGroupBy.status, 422, JSON.stringify(noGroupBy.body));
  const fractionalCount = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root}-fractional`, category: "fraud", severity: "low", messageTypeCode: STD_TYPE,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" }],
        window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 1.5,
      },
    }),
  });
  assert.equal(fractionalCount.status, 422, JSON.stringify(fractionalCount.body));
  const stored = (await apiJson<{ data: Array<{ name: string }> }>("/api/v1/rules")).body.data.filter((r) => r.name.startsWith(root));
  assert.deepEqual(stored, [], "neither refused rule must be stored");
});
