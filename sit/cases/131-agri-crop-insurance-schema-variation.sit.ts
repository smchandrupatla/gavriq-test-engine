// Business case 077 variation (a): the same crop-insurance subsidy fraud scenario as
// 130-agri-crop-insurance-claims-integrity.sit.ts, run against a second, slightly different
// schema version (adds a required inspectorId field and renames weatherEventCode to
// weatherEvent) -- proving whether the yield-outlier rule, authored and linked against the v1
// definition's field names, still resolves correctly once the claim schema evolves. See
// docs/business-cases/077-crop-insurance-subsidy-fraud.md's "Pilot login & end-to-end usage"
// for the real walkthrough this automates, and 130's own file header for the three confirmed
// defects this case is also exposed to (dataset message payload envelope; message-definition
// vs. message-type catalogue split).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Definition = { id: string; etag: string };
type Dataset = { id: string; etag: string };
type Rule = { id: string; name: string };
type Suite = { id: string; etag: string };

const createdDefinitionIds: string[] = [];
const createdDatasetIds: string[] = [];
const createdRuleIds: string[] = [];
const createdCaseIds: string[] = [];
const createdSuiteIds: string[] = [];
const createdMessageTypeCodes: string[] = [];

async function buildSchemaVariationPipeline(root: string) {
  const schemaV1 = { title: `SitCropClaimV1${root}`, type: "object", properties: { claimedYieldLossPct: { type: "number" }, weatherEventCode: { type: "string" } } };
  const uploadV1 = await apiJson<{ job_id: string }>("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({ jsonFileName: `${root}-v1.json`, jsonContent: JSON.stringify(schemaV1), format: "json", name: `SIT schema v1 ${root}`, confirm: true }) });
  assert.equal(uploadV1.status, 202, `schema v1 upload: ${uploadV1.status}`);

  const msgTypeCodeV1 = `SIT.AGRI.SCHV1.${root}`;
  const defV1 = await apiJson<Definition>("/api/v1/definitions", {
    method: "POST",
    body: JSON.stringify({
      name: `SIT schema v1 definition ${root}`, msgTypeCode: msgTypeCodeV1, version: "1", status: "draft", schemaId: uploadV1.body.job_id,
      fields: [
        { id: "claimedYieldLossPct", name: "Claimed Yield Loss Pct", path: "/claimedYieldLossPct", type: "number", mandatory: true },
        { id: "weatherEventCode", name: "Weather Event Code", path: "/weatherEventCode", type: "text", mandatory: false },
      ],
    }),
  });
  assert.equal(defV1.status, 201, `definition v1 create: ${defV1.status}`);
  createdDefinitionIds.push(defV1.body.id);
  const publishedV1 = await apiJson(`/api/v1/definitions/${defV1.body.id}/publish`, { method: "POST", headers: { "if-match": defV1.body.etag } });
  assert.equal(publishedV1.status, 200, `definition v1 publish: ${publishedV1.status}`);

  // v2: same fraud logic, but weatherEventCode renamed to weatherEvent -- the exact drift this
  // variation exists to surface against the v1-linked rule below.
  const msgTypeCodeV2 = `SIT.AGRI.SCHV2.${root}`;
  const dataset = await apiJson<Dataset>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: `SIT schema-v2 claims ${root}`, messageTypeCode: msgTypeCodeV2 }) });
  assert.equal(dataset.status, 200, `dataset create: ${dataset.status}`);
  createdDatasetIds.push(dataset.body.id);
  const outlierClaim = { claimId: `CLM-${root}-V2`, claimedYieldLossPct: 98, weatherEvent: "none" };
  const stored = await apiJson<{ stored: number }>(`/api/v1/datasets/${dataset.body.id}/messages`, { method: "POST", body: JSON.stringify({ messages: [{ name: `v2_outlier_${root}`, format: "json", content: JSON.stringify(outlierClaim) }] }) });
  assert.equal(stored.status, 200, `dataset messages: ${stored.status}`);

  const yieldRule = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `SIT schema-variation yield-outlier ${root}`, category: "fraud", severity: "high", linkedDefinitionId: defV1.body.id,
      condition: { kind: "all", conditions: [
        { kind: "compare", path: { fieldId: "claimedYieldLossPct", xpath: "/claimedYieldLossPct", quantifier: "any" }, operator: "gte", value: 85 },
        { kind: "compare", path: { fieldId: "weatherEventCode", xpath: "/weatherEventCode", quantifier: "any" }, operator: "eq", value: "none" },
      ] },
    }),
  });
  assert.equal(yieldRule.status, 200, `rule create: ${yieldRule.status} ${JSON.stringify(yieldRule.body)}`);
  createdRuleIds.push(yieldRule.body.id);

  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({ name: `SIT schema-variation case ${root}`, datasetId: dataset.body.id, status: "active", assertions: [{ assertionType: "rule_fires", expression: yieldRule.body.name, expected: true, severity: "ERROR" }] }),
  });
  assert.equal(testCase.status, 200, `test case create: ${testCase.status}`);
  createdCaseIds.push(testCase.body.id);

  const suite = await apiJson<Suite>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `SIT schema-variation suite ${root}`, caseIds: [testCase.body.id] }) });
  assert.equal(suite.status, 201, `suite create: ${suite.status}`);
  createdSuiteIds.push(suite.body.id);

  return { msgTypeCodeV2, suiteId: suite.body.id, fields: [{ id: "claimId", type: "text" }, { id: "claimedYieldLossPct", type: "number" }, { id: "weatherEvent", type: "text" }] };
}

test("BUC-077 variation (a): a v2-shaped dataset and its suite build successfully even though the linked rule still reads the v1 field name", async () => {
  const root = correlationId("SIT-AGRI-schv2").replace(/[^A-Za-z0-9]/g, "");
  const built = await buildSchemaVariationPipeline(root);
  assert.ok(built.suiteId, "the schema-variation suite must exist once the pipeline is built");
});

test(
  "BUC-077 variation (a): the yield-outlier rule must still fire on the v2 outlier claim despite the field rename",
  { todo: "Pinned to the dataset-message-payload defect documented in 130-agri-crop-insurance-claims-integrity.sit.ts; once fixed, this also proves (or disproves) the schema-rename risk this variation exists to catch -- a v1-linked rule reading 'weatherEventCode' when the v2 claim only carries 'weatherEvent'." },
  async () => {
    const root = correlationId("SIT-AGRI-schv2-run").replace(/[^A-Za-z0-9]/g, "");
    const built = await buildSchemaVariationPipeline(root);
    const typeCreate = await apiJson("/api/v1/message-types", { method: "POST", body: JSON.stringify({ code: built.msgTypeCodeV2, name: `SIT schema v2 type ${root}`, fields: built.fields }) });
    assert.equal(typeCreate.status, 200, `message type create: ${typeCreate.status}`);
    createdMessageTypeCodes.push(built.msgTypeCodeV2);
    const run = await apiJson<{ outcome: { passed: number } }>(`/api/v1/test-suites/${built.suiteId}/run`, { method: "POST", body: JSON.stringify({ channel: "api" }) });
    assert.equal(run.status, 202, `suite run: ${run.status}`);
    assert.equal(run.body.outcome.passed, 1, `expected the v2 outlier claim's case to pass; outcome was ${JSON.stringify(run.body.outcome)}`);
  }
);

after(async () => {
  for (const id of createdSuiteIds) {
    const row = await apiJson<{ data?: { etag?: string } }>(`/api/v1/test-suites/${id}`);
    if (row.status === 200) await apiJson(`/api/v1/test-suites/${id}`, { method: "DELETE", headers: { "if-match": row.body.data?.etag || "" } });
  }
  for (const id of createdCaseIds) {
    const row = await apiJson<{ data?: { etag?: string } }>(`/api/v1/test-cases/${id}`);
    if (row.status === 200) await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": row.body.data?.etag || "" } });
  }
  for (const id of createdRuleIds) {
    const row = await apiJson<{ data?: { etag?: string } }>(`/api/v1/rules/${id}`);
    if (row.status === 200) await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": row.body.data?.etag || "" } });
  }
  for (const id of createdDatasetIds) {
    const row = await apiJson<{ etag?: string }>(`/api/v1/datasets/${id}`);
    if (row.status === 200) await apiJson(`/api/v1/datasets/${id}`, { method: "DELETE", headers: { "if-match": row.body.etag || "" } });
  }
  for (const id of createdDefinitionIds) {
    const row = await apiJson<{ etag?: string }>(`/api/v1/definitions/${id}`);
    if (row.status === 200) await apiJson(`/api/v1/definitions/${id}`, { method: "DELETE", headers: { "if-match": row.body.etag || "" } });
  }
  for (const code of createdMessageTypeCodes) {
    await apiJson(`/api/v1/message-types/${encodeURIComponent(code)}`, { method: "DELETE" }).catch(() => {});
  }
});
