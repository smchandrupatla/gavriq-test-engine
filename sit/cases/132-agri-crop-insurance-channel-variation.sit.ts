// Business case 077 variation (b): the same crop-insurance subsidy fraud scenario and dataset
// shape as 130-agri-crop-insurance-claims-integrity.sit.ts, delivered over a different channel
// (mq instead of the API Desk simulator) to prove channel-independence of the fraud rules. See
// docs/business-cases/077-crop-insurance-subsidy-fraud.md's "Pilot login & end-to-end usage".
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Rule = { id: string; name: string };

const createdDatasetIds: string[] = [];
const createdDefinitionIds: string[] = [];
const createdRuleIds: string[] = [];
const createdCaseIds: string[] = [];
const createdSuiteIds: string[] = [];
const createdMessageTypeCodes: string[] = [];

async function buildChannelVariationPipeline(root: string) {
  const schema = { title: `SitCropClaimChan${root}`, type: "object", properties: { claimedYieldLossPct: { type: "number" }, weatherEventCode: { type: "string" } } };
  const upload = await apiJson<{ job_id: string }>("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({ jsonFileName: `${root}.json`, jsonContent: JSON.stringify(schema), format: "json", name: `SIT channel schema ${root}`, confirm: true }) });
  assert.equal(upload.status, 202, `schema upload: ${upload.status}`);

  const msgTypeCode = `SIT.AGRI.CHAN.${root}`;
  const def = await apiJson<{ id: string; etag: string }>("/api/v1/definitions", {
    method: "POST",
    body: JSON.stringify({ name: `SIT channel definition ${root}`, msgTypeCode, version: "1", status: "draft", schemaId: upload.body.job_id, fields: [
      { id: "claimedYieldLossPct", name: "Claimed Yield Loss Pct", path: "/claimedYieldLossPct", type: "number", mandatory: true },
      { id: "weatherEventCode", name: "Weather Event Code", path: "/weatherEventCode", type: "text", mandatory: false },
    ] }),
  });
  assert.equal(def.status, 201, `definition create: ${def.status}`);
  createdDefinitionIds.push(def.body.id);
  const published = await apiJson(`/api/v1/definitions/${def.body.id}/publish`, { method: "POST", headers: { "if-match": def.body.etag } });
  assert.equal(published.status, 200, `definition publish: ${published.status}`);

  const dataset = await apiJson<{ id: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: `SIT channel claims ${root}`, messageTypeCode: msgTypeCode }) });
  assert.equal(dataset.status, 200, `dataset create: ${dataset.status}`);
  createdDatasetIds.push(dataset.body.id);
  const stored = await apiJson<{ stored: number }>(`/api/v1/datasets/${dataset.body.id}/messages`, {
    method: "POST",
    body: JSON.stringify({ messages: [{ name: `outlier_${root}`, format: "json", content: JSON.stringify({ claimedYieldLossPct: 96, weatherEventCode: "none" }) }] }),
  });
  assert.equal(stored.status, 200, `dataset messages: ${stored.status}`);

  const rule = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `SIT channel yield-outlier ${root}`, category: "fraud", severity: "high", linkedDefinitionId: def.body.id,
      condition: { kind: "all", conditions: [
        { kind: "compare", path: { fieldId: "claimedYieldLossPct", xpath: "/claimedYieldLossPct", quantifier: "any" }, operator: "gte", value: 85 },
        { kind: "compare", path: { fieldId: "weatherEventCode", xpath: "/weatherEventCode", quantifier: "any" }, operator: "eq", value: "none" },
      ] },
    }),
  });
  assert.equal(rule.status, 200, `rule create: ${rule.status} ${JSON.stringify(rule.body)}`);
  createdRuleIds.push(rule.body.id);

  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({ name: `SIT channel case ${root}`, datasetId: dataset.body.id, status: "active", environment: "mq-simulator", assertions: [{ assertionType: "rule_fires", expression: rule.body.name, expected: true, severity: "ERROR" }] }),
  });
  assert.equal(testCase.status, 200, `test case create: ${testCase.status}`);
  createdCaseIds.push(testCase.body.id);

  const suite = await apiJson<{ id: string }>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `SIT channel suite ${root}`, caseIds: [testCase.body.id] }) });
  assert.equal(suite.status, 201, `suite create: ${suite.status}`);
  createdSuiteIds.push(suite.body.id);

  return { msgTypeCode, suiteId: suite.body.id, fields: [{ id: "claimedYieldLossPct", type: "number" }, { id: "weatherEventCode", type: "text" }] };
}

test("BUC-077 variation (b): the same fraud scenario builds successfully targeting the mq channel instead of the API Desk simulator", async () => {
  const root = correlationId("SIT-AGRI-mq").replace(/[^A-Za-z0-9]/g, "");
  const built = await buildChannelVariationPipeline(root);
  assert.ok(built.suiteId, "the mq-channel suite must exist once the pipeline is built");
});

test(
  "BUC-077 variation (b): running the suite over mq must classify the outlier claim the same way the API channel does",
  { todo: "Pinned to the dataset-message-payload defect documented in 130-agri-crop-insurance-claims-integrity.sit.ts." },
  async () => {
    const root = correlationId("SIT-AGRI-mq-run").replace(/[^A-Za-z0-9]/g, "");
    const built = await buildChannelVariationPipeline(root);
    const typeCreate = await apiJson("/api/v1/message-types", { method: "POST", body: JSON.stringify({ code: built.msgTypeCode, name: `SIT mq channel type ${root}`, fields: built.fields }) });
    assert.equal(typeCreate.status, 200, `message type create: ${typeCreate.status}`);
    createdMessageTypeCodes.push(built.msgTypeCode);
    const run = await apiJson<{ outcome: { passed: number } }>(`/api/v1/test-suites/${built.suiteId}/run`, { method: "POST", body: JSON.stringify({ channel: "mq" }) });
    assert.equal(run.status, 202, `suite run: ${run.status}`);
    assert.equal(run.body.outcome.passed, 1, `expected the mq-channel outlier case to pass; outcome was ${JSON.stringify(run.body.outcome)}`);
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
