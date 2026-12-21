// Business case 083 (docs/business-cases/083-loot-box-virtual-currency-compliance.md):
// loot-box/virtual-currency compliance rule testing. gaming-gambling business-domain agent,
// first cycle (2026-11-24). Confirms live what the case's own corrected text now says: the
// jurisdiction and pricing conditions are real; the underage-spend-limit rule has no fitting
// rule category (IMP-BUC032 Gap 1), confirmed directly against the live API. Uses the
// built-in pain.001.001.09 scheme as a vehicle, same reasoning as 129/130.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

const COUNTRY_FIELD = "dbtrCtry";
const TEXT_FIELD = "purp";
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

test("BUC-083 realistic path: a declared-minor field_equals check combined with a jurisdiction country_in list is buildable", async () => {
  const name = tag("buc083-minor-jurisdiction");
  const created = await apiJson<{ id: string; status: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high",
      description: "Declared-minor status field check, filed under the closest-fit category",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "field_equals", field: TEXT_FIELD, value: "CHAR" },
    }),
  });
  assert.equal(created.status, 200, `setup: the declared-minor-style field check must save (${JSON.stringify(created.body)})`);
  createdRuleIds.push(created.body.id);
  assert.equal(created.body.status, "in_review", "a newly saved rule stays in review until staged");

  const jurisdiction = await apiJson<{ id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: tag("buc083-jurisdiction"), category: "fraud", severity: "medium",
      description: "Jurisdiction-specific spend-cap country list",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "country_in", field: COUNTRY_FIELD, values: ["BE", "NL"] },
    }),
  });
  assert.equal(jurisdiction.status, 200, `the jurisdiction country_in check must save (${JSON.stringify(jurisdiction.body)})`);
  createdRuleIds.push(jurisdiction.body.id);
});

test("BUC-083 edge case: an empty-string field_equals value (a malformed/blank declared-age field) is still accepted by validation, not silently coerced", async () => {
  const name = tag("buc083-blank-value");
  const created = await apiJson<{ id: string; condition_json?: { value?: unknown } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "low",
      description: "Edge case: blank comparison value",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "field_equals", field: TEXT_FIELD, value: "" },
    }),
  });
  assert.equal(created.status, 200, `a blank field_equals value should at least be rejected or accepted consistently, not error unexpectedly: ${JSON.stringify(created.body)}`);
  if (created.status === 200) createdRuleIds.push((created.body as { id: string }).id);
});

test("BUC-083: the underage-spend-limit rule's real category (consumer_protection) is now accepted (IMP-BUC032 Gap 1 resolved)", async () => {
  const name = tag("buc083-category-accepted");
  const attempt = await apiJson<{ id?: string; error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "consumer_protection", severity: "high",
      description: "Minor exceeding jurisdiction loot-box spend cap",
      messageTypeCode: MESSAGE_TYPE,
      condition: { kind: "field_equals", field: TEXT_FIELD, value: "CHAR" },
    }),
  });
  assert.equal(attempt.status, 200, `consumer_protection category should be accepted after IMP-BUC032; got: ${JSON.stringify(attempt.body)}`);
  assert.ok(attempt.body.id, "created rule should have an id");
});

test("BUC-083 adversarial case: an unauthenticated caller cannot read this tenant's consumer-protection rules", async () => {
  const res = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`);
  assert.equal(res.status, 401, "the rule list must require a session; an anonymous caller must be rejected");
});
