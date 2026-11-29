// Business-domain agent (media-advertising), cycle 2026-11-25. Business case 101
// (docs/business-cases/drafts/101-programmatic-supply-chain-ctv-fraud.md): a programmatic
// supply-chain integrity analyst authors (1) an authorized-seller rule over a SupplyChain
// (schain) node's sellerId using the Rule Bench Wave 1 "compare" leaf's notIn list-membership
// operator, and (2) a composite CTV device-spoofing rule combining a distinctCount aggregate
// (how many distinct app bundle IDs one device claims in a sliding window) with a count
// aggregate (bid-request velocity per device in a short window) -- the exact two capability
// rows the case's own Capabilities table claims as "Available" (kinds.ts AGGREGATE_FUNCTIONS/
// WINDOW_TYPES) and "Partially available" (kinds.ts COMPARE_OPERATORS' in/notIn, API/model
// only, no Rule Canvas chip yet). This file is the live-API proof behind those two claims,
// plus one boundary case and two adversarial/malformed-input cases, pure-API (no browser --
// the web console was unreachable from this agent's sandbox this cycle; see the case's own
// "Getting started checklist" for the still-unverified Rule Canvas drag-and-drop side).
//
// A fresh, flat schema is imported per run (own unique root name) so this case never depends
// on another case's fixture message type and leaves nothing behind that could collide with a
// concurrent run.
//
// KNOWN OPEN ISSUE (found live against the deployed stack this cycle, not yet resolved): a
// POST /api/v1/catalog/iso/uploads import that reaches status "stored" (confirmed live:
// fieldCount 4, status "stored") was NOT then queryable by its own `code` at
// GET /api/v1/message-types/:code/fields -- that route answered 404 "Message type not found"
// for a schema this same session had just confirmed stored. 73r-rule-bench-wave1-model.sit.ts
// and 125-data-feeder-responder-api-round-trip.sit.ts both only ever use the pre-seeded fixture
// message type (pain.001.001.09, ENV.messageTypeCode) and never a freshly-imported custom
// scheme at this route, so this gap had no prior live regression coverage. consoleScreens.ts
// lists a separate POST /api/v1/catalog/schemas/convert plus POST /api/v1/message-types for the
// "Create schema" screen, suggesting a stored ISO-catalog import is not automatically the same
// thing as a rule-engine message type and needs an explicit conversion/registration step this
// file does not yet call -- that step was not identified before this agent's sandbox ran out of
// budget this cycle. Filed as IMP-BUC137 (and the matching Jira issue) rather than silently left
// unexplained; `importBidRequestScheme()` below should not be trusted to pass until that spec's
// finding is resolved one way or the other (either a conversion call is added here, or the
// product gap it may represent is fixed).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, pollUntil } from "../lib/client.ts";

type FieldRow = { id: string; xpath: string };
/** The four fields of the flat bid-request/schain scheme importBidRequestScheme() imports. */
type BidField = "bidRequestId" | "sellerId" | "appBundleId" | "deviceId";
type Rule = { id: string; etag: string; name: string; condition_json?: Record<string, unknown> };
type UploadRow = { code: string; status: string; fieldCount?: number; field_count?: number };

const createdRuleIds: string[] = [];

after(async () => {
  for (const id of createdRuleIds) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

function flatXsd(root: string, fields: string[]): string {
  const els = fields.map((f) => `<xs:element name="${f}" type="xs:string"/>`).join("\n        ");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n  <xs:element name="${root}">\n    <xs:complexType>\n      <xs:sequence>\n        ${els}\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n`;
}

/** Imports a fresh flat bid-request/schain scheme and returns a {name -> FieldRow} map once
 *  the import has genuinely finished storing (not merely "parsed"). */
async function importBidRequestScheme(root: string): Promise<Record<BidField, FieldRow>> {
  const fieldNames: BidField[] = ["bidRequestId", "sellerId", "appBundleId", "deviceId"];
  const upload = await apiJson<{ code?: string; status?: string }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ xsdFileName: `${root}.xsd`, xsdContent: flatXsd(root, fieldNames), name: root, format: "flat" }),
  });
  assert.ok([200, 202].includes(upload.status), `scheme upload: ${upload.status} ${JSON.stringify(upload.body)}`);
  const stored = await pollUntil(
    async () => {
      const rows = await apiJson<{ data: UploadRow[] }>("/api/v1/catalog/iso/uploads");
      return (rows.body.data || []).filter((r) => r.code === root);
    },
    (rows) => rows.some((r) => r.status === "stored") || rows.some((r) => r.status === "failed"),
    { timeoutMs: 20_000, intervalMs: 300 },
  );
  const row = stored.find((r) => r.status === "stored");
  assert.ok(row, `scheme ${root} never reached status "stored" (last seen: ${JSON.stringify(stored)})`);
  assert.equal(row!.fieldCount ?? row!.field_count, fieldNames.length, "the imported scheme must carry every field this case needs");

  const fields = await apiJson<{ data: FieldRow[] }>(`/api/v1/message-types/${encodeURIComponent(root)}/fields`);
  assert.equal(fields.status, 200, `fields for ${root}: ${fields.status}`);
  const byName: Partial<Record<BidField, FieldRow>> = {};
  for (const name of fieldNames) {
    const field = fields.body.data.find((f) => f.xpath.endsWith(`/${name}`) || f.id === name);
    assert.ok(field, `imported scheme ${root} has no field matching "${name}" (fields: ${fields.body.data.map((f) => f.xpath).join(", ")})`);
    byName[name] = field!;
  }
  // Every name in fieldNames was asserted present and assigned above, so no key is missing.
  return byName as Record<BidField, FieldRow>;
}

async function saveRule(name: string, condition: Record<string, unknown>, messageTypeCode: string): Promise<Rule> {
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", condition, nullPolicy: "unknown", messageTypeCode }),
  });
  return res.status === 200 ? (createdRuleIds.push(res.body.id), res.body) : (res as unknown as Rule & { status: number });
}

test("BUC-101 programmatic supply-chain fraud: authorized-seller (compare/notIn) and device-spoofing (composite aggregate) rules save against a real bid-request/schain scheme", async () => {
  const root = correlationId("SitBucMedia");
  const f = await importBidRequestScheme(root);
  const SELLER = { xpath: f.sellerId.xpath, fieldId: f.sellerId.id };
  const DEVICE = { xpath: f.deviceId.xpath, fieldId: f.deviceId.id };
  const APPBUNDLE = { xpath: f.appBundleId.xpath, fieldId: f.appBundleId.id };

  // Capability claim 1: the authorized-seller allowlist as ONE list-membership condition
  // (Rule Bench Wave 1 "compare" leaf, operator notIn) -- the case's capability row this
  // proves is "Rule Bench Wave 1 compare (in / notIn list-membership)", rated Partially
  // available because the Rule Canvas palette has no chip for it yet (CANVAS_LEAF_KINDS,
  // apps/api/src/modules/ruleEngine/kinds.ts:33) even though the API/model fully supports it.
  const authorizedSellerCondition = { kind: "compare", path: SELLER, operator: "notIn", values: ["seller-direct-1017", "seller-reseller-2048"] };
  const preview1 = await apiJson<{ data: { dsl: string; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: authorizedSellerCondition, category: "fraud", severity: "high", nullPolicy: "unknown", messageTypeCode: root }),
  });
  assert.equal(preview1.status, 200, JSON.stringify(preview1.body));
  assert.deepEqual(preview1.body.data.problems, [], "the authorized-seller rule must be a reachable, well-formed condition before it is saved");
  const sellerRule = await saveRule(`${root} authorized-seller`, authorizedSellerCondition, root);
  assert.ok(sellerRule.id, `authorized-seller rule did not save: ${JSON.stringify(sellerRule)}`);
  const fetchedSeller = await apiJson<{ data: Rule }>(`/api/v1/rules/${sellerRule.id}`);
  assert.deepEqual(fetchedSeller.body.data.condition_json, authorizedSellerCondition, "the saved authorized-seller condition must round-trip unchanged");

  // Capability claim 2: device-spoofing as a composite of two real rolling-window aggregates
  // (distinctCount of app bundles claimed by one device, and a bid-request-count velocity for
  // that same device) -- the case's "Rule Bench Wave 1 aggregate" row, rated Available.
  const deviceSpoofingCondition = {
    op: "all",
    children: [
      { kind: "aggregate", function: "distinctCount", distinctOn: APPBUNDLE, groupBy: [DEVICE], window: { type: "sliding", length: "PT5M", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 3 },
      { kind: "aggregate", function: "count", groupBy: [DEVICE], window: { type: "sliding", length: "PT1M", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 50 },
    ],
  };
  const preview2 = await apiJson<{ data: { dsl: string; sequence: boolean; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: deviceSpoofingCondition, category: "fraud", severity: "high", nullPolicy: "unknown", messageTypeCode: root }),
  });
  assert.equal(preview2.status, 200, JSON.stringify(preview2.body));
  assert.equal(preview2.body.data.sequence, true, "a rule combining two rolling-window aggregates must be judged over a sequence of bid requests, not one in isolation");
  assert.deepEqual(preview2.body.data.problems, []);
  const deviceRule = await saveRule(`${root} device-spoofing`, deviceSpoofingCondition, root);
  assert.ok(deviceRule.id, `device-spoofing composite rule did not save: ${JSON.stringify(deviceRule)}`);
  const fetchedDevice = await apiJson<{ data: Rule }>(`/api/v1/rules/${deviceRule.id}`);
  assert.equal((fetchedDevice.body.data.condition_json as { op?: string }).op, "all", "the canonical Wave 1 composite tree is what gets stored, not a flattened approximation");
});

test("BUC-101 edge case: a 1-second sliding window and a threshold of 1 (the tightest meaningful bid-request-velocity rule) saves and reads back unchanged", async () => {
  const root = correlationId("SitBucMediaEdge");
  const f = await importBidRequestScheme(root);
  const DEVICE = { xpath: f.deviceId.xpath, fieldId: f.deviceId.id };
  const tightestVelocity = {
    kind: "aggregate", function: "count", groupBy: [DEVICE],
    window: { type: "sliding", length: "PT1S", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 1,
  };
  const preview = await apiJson<{ data: { problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: tightestVelocity, category: "fraud", severity: "high", nullPolicy: "unknown", messageTypeCode: root }),
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.data.problems, [], "a 1-second window with threshold 1 is a legitimate boundary (any bid request from this device at all counts), not an invalid rule");
  const rule = await saveRule(`${root} tightest-velocity`, tightestVelocity, root);
  assert.ok(rule.id, `boundary-window rule did not save: ${JSON.stringify(rule)}`);
  const fetched = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
  const stored = fetched.body.data.condition_json as { window?: { length?: string }; threshold?: number };
  assert.equal(stored.window?.length, "PT1S", "the 1-second window must be stored exactly, not rounded up to a coarser default");
  assert.equal(stored.threshold, 1, "the threshold of 1 must be stored exactly");
});

test("BUC-101 adversarial: a mistyped schain field path, and a wrong-type comparison on sellerId, are both refused rather than silently saved as unreachable rules", async () => {
  const root = correlationId("SitBucMediaAdv");
  await importBidRequestScheme(root);
  // An analyst typo'ing the schain sellerId field's xpath -- the saved rule would be a condition
  // on a path the imported scheme does not have, so it could never match any real bid request.
  const ghostPath = { kind: "compare", path: { xpath: `/${root}/sellerIdTypo` }, operator: "exists" };
  const ghost = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: correlationId("SitBucMediaGhost"), category: "fraud", severity: "low", messageTypeCode: root, condition: ghostPath }),
  });
  assert.equal(ghost.status, 422, `a condition on a non-existent schain field path must be refused, not saved: ${JSON.stringify(ghost.body)}`);
  assert.match(JSON.stringify(ghost.body), /could never match/, "the refusal must say why, not just fail generically");

  // An analyst treating sellerId (a text identifier) as an orderable number -- "gt" on a
  // seller/device ID string is a type-mismatched condition that can never mean anything.
  const fields = await apiJson<{ data: FieldRow[] }>(`/api/v1/message-types/${encodeURIComponent(root)}/fields`);
  const sellerField = fields.body.data.find((field) => field.xpath.endsWith("/sellerId"));
  assert.ok(sellerField, "setup: sellerId must exist on the freshly imported scheme");
  const wrongType = { kind: "compare", path: { xpath: sellerField!.xpath, fieldId: sellerField!.id }, operator: "gt", value: 5 };
  const typeMismatch = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: correlationId("SitBucMediaTypeMismatch"), category: "fraud", severity: "low", messageTypeCode: root, condition: wrongType }),
  });
  assert.equal(typeMismatch.status, 422, `"gt" against a text seller ID must be refused as a type mismatch, not saved as a rule that can never fire: ${JSON.stringify(typeMismatch)}`);
});
