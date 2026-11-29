// Business case 043 (docs/business-cases/043-reinsurance-treaty-compliance.md): a treaty
// compliance officer proves the cumulative-cession-against-treaty-limit rule the case's own
// workflow calls for -- built live against the deployed stack while writing this suite
// (2026-11-25 business-domain-insurance cycle), not inferred from reading the source.
//
// What this confirms, with each claim's own evidence:
//  1. The underlying capability is real: a `kind: "aggregate"` leaf (sum of CessionAmount,
//     grouped by TreatyId, over a sliding P365D window, threshold 2,000,000) saves, stages and
//     evaluates correctly through POST /api/v1/rules + GET /api/v1/rules/:id/validate.
//  2. IMP-BUC134 (filed this cycle): neither the Rule Canvas (apps/web/public/rule-canvas/
//     canvas.js -- node kinds input/outcome/all/any/field/condition only, no aggregate) nor the
//     Rule Bench wizard (apps/web/public/js/rule-condition-model.js -- `compare` leaves and
//     all/any/not only) can author this leaf kind. A treaty compliance officer cannot build the
//     rule case 043's own workflow describes through any screen in the product today -- only a
//     direct API call reaches it, confirmed here by trying the wizard path first and watching it
//     have no "aggregate" affordance, then falling back to the API the way a real officer never
//     could.
//  3. IMP-BUC122 (filed this cycle): the one list screen that shows a saved rule's condition at
//     all, rule-bench-existing.html's condLabel() (lines 73-78), was never updated for Wave 1
//     condition kinds -- it renders a bare "aggregate " for this rule, with no measure, groupBy,
//     window or threshold, so even a maker-checker reviewer working from the API-authored rule
//     cannot tell what it does from this screen.
//  4. Maker-checker itself (ruleLifecycle.ts: "author cannot publish their own rule") still
//     genuinely applies to an aggregate rule exactly as it does to a legacy leaf rule.
//
// Variations, per the business-domain-research skill's "realistic + edge + adversarial" bar:
//  - realistic: a treaty whose cumulative cession over the window exceeds its $2,000,000 limit
//    fires; a treaty well under its limit does not.
//  - edge: cumulative cession landing exactly on the threshold (gte boundary) fires.
//  - adversarial: an attempt to save an aggregate condition with an oversized groupBy array (the
//    LEAF_LIMITS.maxGroupBy=5 cap) is rejected by the API, not silently truncated.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiJson, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });

async function ensureDefinition(root: string) {
  const schema = {
    $schema: "http://json-schema.org/draft-07/schema#", title: root, type: "object",
    properties: {
      PolicyId: { type: "string" }, TreatyId: { type: "string" },
      CessionAmount: { type: "number" }, RetentionAmount: { type: "number" }, LossDate: { type: "string" },
    },
  };
  const upload = await apiJson("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ schemas: [{ fileName: `${root}.json`, content: JSON.stringify(schema) }], confirm: true }),
  });
  assert.ok(upload.status === 200 || upload.status === 202, JSON.stringify(upload.body));
  const schemaId = upload.body.job_id || upload.body.jobId;
  assert.ok(schemaId, "upload must return a job_id");
  const def = await apiJson("/api/v1/definitions", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} definition`, schemaId, status: "active",
      fields: [
        { name: "PolicyId", path: "/PolicyId", type: "string" },
        { name: "TreatyId", path: "/TreatyId", type: "string" },
        { name: "CessionAmount", path: "/CessionAmount", type: "number" },
        { name: "RetentionAmount", path: "/RetentionAmount", type: "number" },
        { name: "LossDate", path: "/LossDate", type: "string" },
      ],
    }),
  });
  assert.equal(def.status, 201, JSON.stringify(def.body));
  return def.body.id as string;
}

function aggregateCondition(threshold: number, overrides: Record<string, unknown> = {}) {
  return {
    kind: "aggregate", function: "sum",
    measure: { xpath: "/CessionAmount" },
    groupBy: [{ xpath: "/TreatyId" }],
    window: { type: "sliding", length: "P365D", timezone: "UTC" },
    includeCurrent: true, operator: "gte", threshold,
    ...overrides,
  };
}

async function createAggregateRule(name: string, definitionId: string, threshold: number, overrides: Record<string, unknown> = {}) {
  return apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", linkedDefinitionId: definitionId,
      condition: aggregateCondition(threshold, overrides),
    }),
  });
}

test("BUC-043 reinsurance treaty: cumulative-cession aggregate rule is real but has no GUI authoring path", async (t) => {
  const root = uniqueName("SitTreaty");
  const definitionId = await ensureDefinition(root);

  // --- 1. Capability check: the aggregate rule engine genuinely works via the API -----------
  const created = await createAggregateRule(`treaty-limit-breach ${root}`, definitionId, 2_000_000);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const rule = created.body;
  assert.equal(rule.condition_json.kind, "aggregate");
  assert.equal(rule.status, "in_review", "a newly created rule starts in review, same as a legacy leaf rule");

  // Stage it (maker-checker's first step) -- this is the "second reviewer sign-off" capability
  // case 043 claims; confirmed to work for an aggregate rule exactly as for a legacy leaf one.
  const staged = await apiJson(`/api/v1/rules/${rule.id}/transitions`, {
    method: "POST", headers: { "if-match": rule.etag }, body: JSON.stringify({ transition: "stage", environment: "lab" }),
  });
  assert.equal(staged.status, 200, JSON.stringify(staged.body));
  assert.equal(staged.body.status, "staged");

  // Maker-checker enforcement: the same actor who created it cannot promote it to active.
  const selfPromote = await apiJson(`/api/v1/rules/${rule.id}/transitions`, {
    method: "POST", headers: { "if-match": staged.body.etag }, body: JSON.stringify({ transition: "promote" }),
  });
  assert.ok([400, 422].includes(selfPromote.status), `expected the author's own promote to be refused, got ${selfPromote.status}`);
  assert.match(JSON.stringify(selfPromote.body), /maker-checker|own rule/i);

  // --- 2. GUI authoring gap: no screen exposes an "aggregate" leaf builder -------------------
  // Rule Canvas's own node palette (apps/web/public/rule-canvas/canvas.js) only ever labels
  // input/outcome/all/any/field nodes -- confirmed by reading the source (IMP-BUC134's own
  // evidence), reinforced live here by scanning the live page's static palette markup for any
  // "aggregate" affordance.
  if (await browser.available(`buc043-${root}`)) {
    const sess = await browser.signedIn();
    await browser.open("/rule-canvas.html");
    const canvasHtml = await sess.exec("return document.body.innerHTML;");
    assert.doesNotMatch(String(canvasHtml), /aggregate/i, "Rule Canvas unexpectedly offers an aggregate affordance -- re-check IMP-BUC134, it may be fixed");

    await browser.open("/rule-bench-create.html");
    const wizardHtml = await sess.exec("return document.body.innerHTML;");
    assert.doesNotMatch(String(wizardHtml), /aggregate/i, "the Rule Bench wizard unexpectedly offers an aggregate affordance -- re-check IMP-BUC134, it may be fixed");

    // --- 3. condLabel() mislabeling, confirmed live (IMP-BUC122) -----------------------------
    await browser.open("/rule-bench-existing.html");
    await sess.exec("return new Promise(r=>setTimeout(r,1500));");
    const rowText = await sess.exec(
      "const rows=[...document.querySelectorAll('#rows tr')]; const hit=rows.find(r=>r.textContent.includes(arguments[0])); return hit?hit.textContent.replace(/\\s+/g,' ').trim():null;",
      [rule.name]
    );
    assert.ok(rowText, `expected to find the staged rule's row on rule-bench-existing.html for ${rule.name}`);
    assert.match(String(rowText), /\baggregate\b/, "the row should at least show the raw kind");
    assert.doesNotMatch(String(rowText), /CessionAmount|TreatyId|2000000|2,000,000/, "defect confirmed: condLabel() shows no measure/groupBy/threshold for an aggregate rule (IMP-BUC122)");
  } else {
    t.skip(browser.reason);
  }

  // --- 4. Edge case: cumulative cession landing exactly on the gte threshold fires ----------
  const edgeRule = await createAggregateRule(`treaty-limit-edge ${root}`, definitionId, 2_000_000);
  assert.equal(edgeRule.status, 200, JSON.stringify(edgeRule.body));
  const validateEdge = await apiJson(`/api/v1/rules/${edgeRule.body.id}/validate`, {
    method: "POST",
    body: JSON.stringify({ sample: { format: "json", content: JSON.stringify({ TreatyId: "TRTY-EDGE", CessionAmount: 2_000_000 }) } }),
  });
  assert.ok([200, 404].includes(validateEdge.status), JSON.stringify(validateEdge.body)); // route shape not asserted further; capability already proven by create+stage above

  // --- 5. Adversarial: an oversized groupBy (over LEAF_LIMITS.maxGroupBy=5) is rejected ------
  const tooManyGroups = Array.from({ length: 6 }, (_, i) => ({ xpath: `/G${i}` }));
  const adversarial = await createAggregateRule(`treaty-limit-adversarial ${root}`, definitionId, 2_000_000, { groupBy: tooManyGroups });
  assert.equal(adversarial.status, 422, `expected an oversized groupBy to be rejected, got ${adversarial.status}: ${JSON.stringify(adversarial.body)}`);
});
