// Business case 024 (docs/business-cases/024-real-time-payments-fraud-rules.md), walked by the
// banking-payments business-domain agent (2026-11-24) as a real-time-payments fraud analyst:
// pre-send mule-destination and velocity rules on the ISO 20022 credit-transfer messages an
// instant rail (SEPA Inst / FedNow / UK FPS ISO migration) carries.
//
// Variations, per .claude/agents/business-domain-agent.md "Test variations, not one happy path":
//  - BP24-1 realistic: a mule-list (compare `in` on Creditor IBAN) OR velocity (count per Debtor
//    IBAN over a sliding 10-minute window) rule previews cleanly; BP24-1b saves it (IMP-BUC140,
//    todo: the save is refused today although the preview reports no problems).
//  - BP24-2 edge: the same rule on pacs.008.001.08, the interbank message an instant rail
//    actually settles, with a 20-second window (the SCT Inst / IPR 10-second-plus-margin scale).
//  - BP24-3 adversarial: an empty mule list and a negative velocity threshold are refused (422),
//    never stored as a rule that silently never fires.
//  - BP24-4 defect (IMP-BUC120, todo until fixed): pacs.008.001.08's built-in field catalogue
//    offers no Creditor name and labels IntrBkSttlmAmt "Instructed amount", so a payee-name /
//    Verification-of-Payee style mule rule on the instant message cannot be written.
//  - BP24-5 gap (IMP-BUC132, todo until built): a receive-then-forward (pass-through mule)
//    sequence condition is refused -- Wave 2 "sequences" are absent from ruleEngine/kinds.ts.
// Every rule this file creates is deleted in the after hook. All accounts are synthetic.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Rule = { id: string; etag: string; name: string };
type Preview = { data: { dsl: string; sequence: boolean; problems: string[] } };
const created: Rule[] = [];

after(async () => {
  for (const rule of created) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

const MULES: [string, string] = ["GB29MULE60161331926819", "GB94MULE20201555555555"];
const PAIN = {
  code: "pain.001.001.09",
  cdtrIban: { fieldId: "cdtrIban", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN" },
  dbtrIban: { fieldId: "dbtrIban", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/DbtrAcct/Id/IBAN" },
};
const PACS = {
  code: "pacs.008.001.08",
  cdtrIban: { fieldId: "cdtrIban", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/CdtrAcct/Id/IBAN" },
  dbtrIban: { fieldId: "dbtrIban", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/DbtrAcct/Id/IBAN" },
};

function muleOrVelocity(m: typeof PAIN, opts: { mules?: string[]; window?: string; threshold?: number } = {}) {
  return {
    op: "any",
    children: [
      { kind: "compare", path: m.cdtrIban, operator: "in", values: opts.mules ?? MULES },
      { kind: "aggregate", function: "count", groupBy: [m.dbtrIban], window: { type: "sliding", length: opts.window ?? "PT10M", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: opts.threshold ?? 5 },
    ],
  };
}

function preview(messageTypeCode: string, condition: unknown) {
  return apiJson<Preview & { error?: { message?: string } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ category: "fraud", severity: "high", messageTypeCode, condition }),
  });
}

test("BP24-1 a pre-send mule-list OR velocity rule previews cleanly on pain.001", async () => {
  const pv = await preview(PAIN.code, muleOrVelocity(PAIN));
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.deepEqual(pv.body.data.problems, []);
  assert.equal(pv.body.data.sequence, true, "a velocity leaf makes the rule a sequence rule");
  assert.match(pv.body.data.dsl, /CdtrAcct\/Id\/IBAN in \["GB29MULE60161331926819"/);
  assert.match(pv.body.data.dsl, /count\(events\) per .*DbtrAcct\/Id\/IBAN over sliding PT10M/);
});

// IMP-BUC140: on 2026-11-24 the live API answered this save with 422 `Condition field "" is
// not a field on pain.001.001.09` although the preview above reported problems: [] --
// detectionRules.ts walkConditionFields()/hasLegacyLeaf() only recognise the legacy
// `{ kind: all|any|not }` wrapper, so a Wave 1 `{ op, children }` group falls through as a
// field-less legacy leaf. Todo until fixed; the preview/save disagreement is the defect.
test("BP24-1b the previewed mule-list OR velocity rule also saves (preview and save agree)", { todo: "IMP-BUC140" }, async () => {
  const name = correlationId("SitBP24MuleVelocity");
  const saved = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "high", messageTypeCode: PAIN.code, condition: muleOrVelocity(PAIN) }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  created.push(saved.body);
  const fetched = await apiJson<{ data: Rule }>(`/api/v1/rules/${saved.body.id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.data.name, name);
});

test("BP24-2 edge: the same rule on pacs.008 with a 20-second instant-rail window", async () => {
  const pv = await preview(PACS.code, muleOrVelocity(PACS, { window: "PT20S", mules: [MULES[0]], threshold: 1 }));
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.deepEqual(pv.body.data.problems, [], "IBAN paths exist on pacs.008, so the rule can match");
  assert.match(pv.body.data.dsl, /over sliding PT20S/);
});

test("BP24-3 adversarial: an empty mule list and a negative velocity threshold are refused", async () => {
  const empty = await preview(PACS.code, muleOrVelocity(PACS, { mules: [] }));
  assert.equal(empty.status, 422, JSON.stringify(empty.body));
  assert.match(JSON.stringify(empty.body), /values list/);
  const negative = await preview(PACS.code, muleOrVelocity(PACS, { threshold: -3 }));
  assert.equal(negative.status, 422, JSON.stringify(negative.body));
  assert.match(JSON.stringify(negative.body), /threshold must be a number, 0 or more/);
});

test("BP24-4 pacs.008 offers Creditor name and labels the settlement amount truthfully", { todo: "IMP-BUC120" }, async () => {
  const cat = await apiJson<{ data: Array<{ fieldId: string; xpath: string; label: string }> }>(`/api/v1/rules/field-catalog?messageTypeCode=${PACS.code}`);
  assert.equal(cat.status, 200, JSON.stringify(cat.body));
  assert.ok(cat.body.data.some((f) => f.xpath === "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/Cdtr/Nm"), "Creditor name (Cdtr/Nm) is offered for payee-name / VoP-style rules");
  const settle = cat.body.data.find((f) => f.xpath === "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt");
  assert.ok(settle, "the interbank settlement amount is offered");
  assert.doesNotMatch(settle!.label, /^Instructed amount$/, "IntrBkSttlmAmt is the interbank settlement amount, not InstdAmt");
  const pv = await preview(PACS.code, { kind: "compare", path: { xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/Cdtr/Nm" }, operator: "exists" });
  assert.deepEqual(pv.body.data?.problems, [], "a creditor-name rule on pacs.008 can match");
});

test("BP24-5 a receive-then-forward (pass-through mule) sequence condition is accepted", { todo: "IMP-BUC132" }, async () => {
  const pv = await preview(PACS.code, {
    kind: "sequence",
    within: "PT30M",
    correlate: { from: PACS.cdtrIban, to: PACS.dbtrIban },
    steps: [
      { kind: "compare", path: PACS.cdtrIban, operator: "exists" },
      { kind: "compare", path: PACS.dbtrIban, operator: "exists" },
    ],
  });
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.deepEqual(pv.body.data.problems, []);
});
