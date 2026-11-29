// Rule Bench Phase 2, Piece 1 -- the Wave 1 rule model on the live stack.
// A rule can now be written the way a production screening rule is: a path into the message,
// composition with all / any / not / atLeast(k), a compare leaf, a geography leaf and an
// aggregate (velocity) leaf. These cases prove, against the deployed API and database:
//  - the field picker lists a message type's real paths (GET /api/v1/rules/field-catalog);
//  - the preview renders the DSL, plain English and FEEL for a composed rule;
//  - a velocity rule saves, keeps its null policy and message type, and exports to DMN as a
//    composed FEEL expression (before Phase 2 every composed rule exported as `field = ""`);
//  - a rule whose path resolves to nothing, or that names no message type, is refused (422)
//    instead of saving a rule that could never match.
// Every rule this file creates is deleted again in the after hook, whatever the outcome.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Rule = { id: string; etag: string; name: string; null_policy?: string; message_type_code?: string | null; condition_json?: Record<string, unknown> };
const created: Rule[] = [];

after(async () => {
  for (const rule of created) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

const TYPE = "pain.001.001.09";
const AMOUNT = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", fieldId: "instdAmt" };
const PAYEE = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" };
const COUNTRY = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/PstlAdr/Ctry", fieldId: "cdtrCtry" };
const VELOCITY = {
  op: "all",
  children: [
    { kind: "compare", path: AMOUNT, operator: "between", values: [9000, 9999.99] },
    { kind: "aggregate", function: "count", groupBy: [PAYEE], window: { type: "sliding", length: "PT24H", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 3,
      filter: { kind: "compare", path: AMOUNT, operator: "between", values: [9000, 9999.99] } },
    { op: "not", children: [{ kind: "geography", paths: [COUNTRY], values: ["XA"] }] },
  ],
};

test("RW1 the field picker lists the real paths of a message type", async () => {
  const res = await apiJson<{ data: Array<{ fieldId: string; xpath: string; type: string }>; source: { kind: string } }>(`/api/v1/rules/field-catalog?messageTypeCode=${TYPE}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.source.kind, "messageType");
  const amount = res.body.data.find((f) => f.fieldId === "instdAmt");
  assert.ok(amount, "the instructed amount is offered");
  assert.equal(amount!.xpath, AMOUNT.xpath);
  assert.equal(amount!.type, "amount");
  const none = await apiJson("/api/v1/rules/field-catalog");
  assert.equal(none.status, 422, "a picker with no source is refused, not an empty list");
});

test("RW2 the preview renders DSL, English and FEEL for a composed velocity rule", async () => {
  const res = await apiJson<{ data: { dsl: string; explanation: string; feel: string; sequence: boolean; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: VELOCITY, category: "aml", severity: "high", nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.body.data.dsl, /^ALERT high aml if ALL\(/);
  assert.match(res.body.data.dsl, /count\(events\) where .* per .*Cdtr\/Nm over sliding PT24H \(UTC, including this event\) >= 3/);
  assert.match(res.body.data.dsl, /\(missing values: unknown\)$/);
  assert.equal(res.body.data.sequence, true, "a velocity rule is judged over a sequence");
  assert.deepEqual(res.body.data.problems, []);
  assert.match(res.body.data.feel, /aggregate\("count"/);
});

test("RW3 a velocity rule saves with its null policy and message type, and exports to DMN as one composed expression", async () => {
  const name = correlationId("SitWave1Velocity");
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "aml", severity: "high", condition: VELOCITY, nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  created.push(res.body);
  const fetched = await apiJson<{ data: Rule }>(`/api/v1/rules/${res.body.id}`);
  assert.equal(fetched.body.data.null_policy, "unknown");
  assert.equal(fetched.body.data.message_type_code, TYPE);
  assert.equal((fetched.body.data.condition_json as { op?: string }).op, "all", "the canonical Wave 1 tree is stored");
  const dmn = await apiJson<{ feel: string; xml: string }>("/api/v1/dmn/export", { method: "POST", body: JSON.stringify({ name, category: "aml", severity: "high", condition: fetched.body.data.condition_json }) });
  assert.equal(dmn.status, 200, JSON.stringify(dmn.body));
  assert.doesNotMatch(dmn.body.feel, /field = ""/, "a composed rule no longer exports as one empty-field test");
  assert.match(dmn.body.feel, /\(instdAmt >= 9000 and instdAmt <= 9999\.99\)/);
});

test("RW4 a rule that could never match is refused instead of saved", async () => {
  const names = [correlationId("SitWave1Ghost"), correlationId("SitWave1TextOrder"), correlationId("SitWave1NoSource")];
  const ghost = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: names[0], category: "fraud", severity: "low", messageTypeCode: TYPE,
      condition: { kind: "compare", path: { xpath: "/Document/CstmrCdtTrfInitn/NoSuchElement" }, operator: "exists" } }),
  });
  assert.equal(ghost.status, 422, JSON.stringify(ghost.body));
  assert.match(JSON.stringify(ghost.body), /could never match/);
  const textOrder = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: names[1], category: "fraud", severity: "low", messageTypeCode: TYPE,
      condition: { kind: "compare", path: PAYEE, operator: "gt", value: 5 } }),
  });
  assert.equal(textOrder.status, 422, "gt on a name field is refused");
  const noSource = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: names[2], category: "fraud", severity: "low", condition: { kind: "compare", path: AMOUNT, operator: "gte", value: 1 } }),
  });
  assert.equal(noSource.status, 422, "a Wave 1 path with no message type or definition is refused");
  const stored = (await apiJson<{ data: Rule[] }>("/api/v1/rules")).body.data.filter((r) => names.includes(r.name));
  assert.deepEqual(stored, [], "none of the refused rules was stored");
});
