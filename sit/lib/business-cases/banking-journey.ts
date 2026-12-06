// The journey every Banking & Payments business case (sit/cases/200-209) walks over the live API,
// driven by the data in banking-specs.ts. One call, registerBankingCase(spec), registers the
// permanent test set for one case, mirroring the case's own workflow:
//
//   step 1  import the scheme            -> BC<id>-1   (+ an empty scheme is refused)
//   steps 2-3  author the rules          -> BC<id>-2   (+ unknown field / wrong type / duplicate refused)
//   step 6  seeded scenarios             -> BC<id>-3-<rule>  (Rule Canvas simulate, boundary included)
//   checkpoint  maker-checker            -> BC<id>-4   (self-approval refused, second actor approves)
//   step 4  seeded dataset               -> BC<id>-5   (+ malformed and duplicate messages refused)
//   steps 5, 7  suite, run, evidence     -> BC<id>-6   (test case, suite, evidence pack, run deliveries, audit)
//   gaps    documented, not passing      -> BC<id>-G-<key>  (node:test todo, marked needs-product)
//
// All of it is plain API traffic, the same calls the console screens make, so it needs the deployed
// stack (release gate) and no browser. The same data is proven DB-free in
// tests/business-case-banking-specs.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, expectedDeliveryStatus } from "../client.ts";
import { ENV } from "../env.ts";
import { parseCondition } from "../../../apps/api/src/modules/conditionTree.ts";
import { generateBatch } from "../../../apps/api/src/modules/generator.ts";
import { evaluateRuleOnMessage, evaluateRuleOnSequence, fieldCatalogFromMessageType } from "../../../apps/api/src/modules/ruleEngine/engine.ts";
import { apiAs, loginAs, secondActor } from "../selenium/business-cases.mjs";
import { canvasDocFor, jsonSchemaFor, stepMapOf, type CaseSpec, type GapSpec, type RuleSpec } from "./banking-specs.ts";

/** Already-onboarded standard message type, used wherever a dataset or run needs a generatable type. */
export const STD_TYPE = "pain.001.001.09";
const PLACEHOLDER_SCHEME = "sben.001.001.01";

export function uniqueName(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.replace(/[^A-Za-z0-9]/g, "");
}

/** The label Message Designer shows for a snake_case field key (schemaParser.ts titleFromKey). */
export function expectedLabel(key: string): string {
  return key.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

type Cleanup = { path: string; needsEtag: boolean };

/** Best-effort removal of everything a file created, newest first. Never fails a case. */
export function cleanupRegistry() {
  const items: Cleanup[] = [];
  return {
    track(path: string, needsEtag = true) { items.push({ path, needsEtag }); },
    async run() {
      for (const item of items.reverse()) {
        try {
          const headers: Record<string, string> = {};
          if (item.needsEtag) {
            const current = await apiJson<{ etag?: string; data?: { etag?: string } }>(item.path);
            const etag = current.body?.data?.etag ?? current.body?.etag;
            if (current.status !== 200 || !etag) continue;
            headers["if-match"] = etag;
          }
          await apiJson(item.path, { method: "DELETE", headers });
        } catch { /* best-effort only */ }
      }
    },
  };
}

type SchemeResult = { id: string; msgType: string; fieldCount: number; findings: unknown[] };

export async function importScheme(spec: CaseSpec, root: string, content?: unknown): Promise<SchemeResult> {
  const msgType = uniqueName(`Bc${spec.id}${root}`);
  const body = content ?? jsonSchemaFor(spec, msgType);
  const res = await apiJson<SchemeResult>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({ name: `SIT ${msgType}`, fileName: `${msgType}.json`, content: JSON.stringify(body), overrideMsgType: msgType }),
  });
  assert.equal(res.status, 200, `schema import for ${msgType} must succeed: ${JSON.stringify(res.body)}`);
  return res.body;
}

type FieldRow = { id: string; label: string; type: string; required: boolean; xpath: string };

async function fieldsOf(msgType: string): Promise<FieldRow[]> {
  const res = await apiJson<{ data: FieldRow[] }>(`/api/v1/message-types/${encodeURIComponent(msgType)}/fields`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
}

type RuleRow = { id: string; etag: string; name: string; status: string; condition_json: unknown; created_by?: string };

async function storeRule(rule: RuleSpec, msgType: string, tag: string, extra: Record<string, unknown> = {}): Promise<RuleRow> {
  const res = await apiJson<RuleRow>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${rule.name} ${tag}`, category: rule.category, severity: rule.severity,
      source: "Business case SIT", description: rule.description, messageTypeCode: msgType, condition: rule.condition, ...extra,
    }),
  });
  assert.equal(res.status, 200, `rule "${rule.key}" must be accepted: ${JSON.stringify(res.body)}`);
  return res.body;
}

function plain(value: unknown): unknown { return JSON.parse(JSON.stringify(value)); }

async function simulate(rule: RuleSpec, payload: Record<string, unknown>) {
  const res = await apiJson<{ data: { condition: unknown; simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({ ...canvasDocFor(rule), payload }),
  });
  assert.equal(res.status, 200, `canvas simulate failed: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

async function makeDataset(name: string, messages: number) {
  const made = await apiJson<{ id: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name, messageTypeCode: STD_TYPE }) });
  assert.equal(made.status, 200, `dataset setup failed: ${JSON.stringify(made.body)}`);
  const assembled = await apiJson(`/api/v1/datasets/${made.body.id}/assemble`, {
    method: "POST", body: JSON.stringify({ items: [{ kind: "message_type", ref: STD_TYPE, count: messages }] }),
  });
  assert.equal(assembled.status, 200, `dataset assemble failed: ${JSON.stringify(assembled.body)}`);
  return made.body.id;
}

async function makeSuite(root: string, cleanup: ReturnType<typeof cleanupRegistry>) {
  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} regression case`, status: "active" }) });
  assert.equal(testCase.status, 200, JSON.stringify(testCase.body));
  cleanup.track(`/api/v1/test-cases/${testCase.body.id}`);
  const suite = await apiJson<{ id: string }>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} regression suite`, caseIds: [testCase.body.id] }) });
  assert.equal(suite.status, 201, JSON.stringify(suite.body));
  cleanup.track(`/api/v1/test-suites/${suite.body.id}`);
  return { caseId: testCase.body.id, suiteId: suite.body.id, suiteName: `${root} regression suite` };
}

type Row = Record<string, unknown> & { created_at?: string; createdAt?: string; at?: string; actor_user_id?: string; actorUserId?: string; actor?: string; status?: string; detail?: string };
function rowsOf(body: unknown): Row[] {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  return Array.isArray(b) ? (b as Row[]) : Array.isArray(b.data) ? (b.data as Row[]) : [];
}

// ------------------------------------------------------------------------------------------------
// Gap executors: each asserts the CORRECT behaviour, which fails today (run as a node:test todo).
// ------------------------------------------------------------------------------------------------
async function previewCondition(condition: unknown) {
  return apiJson<{ data?: { problems?: string[] }; error?: { message?: string } }>("/api/v1/rules/preview", {
    method: "POST", body: JSON.stringify({ condition, category: "aml", severity: "high" }),
  });
}

const GAP_EXECUTORS: Record<string, (spec: CaseSpec, cleanup: ReturnType<typeof cleanupRegistry>) => Promise<void>> = {
  "evidence-pack-results": async (spec, cleanup) => {
    const { suiteId } = await makeSuite(uniqueName(`Bc${spec.id}Ev`), cleanup);
    const pack = await apiJson<{ scheme: string; cases: Array<{ result: string }> }>(`/api/v1/test-suites/${suiteId}/evidence`);
    assert.equal(pack.status, 200);
    assert.notEqual(pack.body.scheme, PLACEHOLDER_SCHEME, "the pack must name the suite's real scheme, not the placeholder");
    for (const c of pack.body.cases) assert.notEqual(c.result, "stored", "each case must carry its real result, not the fabricated \"stored\"");
  },
  "fuzzy-name-match": async () => {
    const res = await previewCondition({ kind: "fuzzyMatch", path: { xpath: "/receiver_name", fieldId: "receiver_name" }, value: "MUHAMMAD AL NOOR", threshold: 0.85 });
    assert.equal(res.status, 200, `a fuzzy name-match condition must be accepted: ${JSON.stringify(res.body)}`);
  },
  "deviation-from-baseline": async () => {
    const res = await previewCondition({ kind: "deviation", path: { xpath: "/invoice_value", fieldId: "invoice_value" }, baseline: { xpath: "/market_price_reference", fieldId: "market_price_reference" }, tolerancePct: 25 });
    assert.equal(res.status, 200, `a deviation-from-baseline condition must be accepted: ${JSON.stringify(res.body)}`);
  },
  "ownership-graph": async () => {
    const res = await previewCondition({ kind: "ownershipGraph", path: { xpath: "/beneficial_owner", fieldId: "beneficial_owner" }, depth: 3, matchesList: "PEP" });
    assert.equal(res.status, 200, `an ownership-graph condition must be accepted: ${JSON.stringify(res.body)}`);
  },
  "relative-date-staleness": async (spec) => {
    const res = await previewCondition({ kind: "compare", path: { xpath: "/re_review_due_date", fieldId: "re_review_due_date" }, operator: "lt", value: "now" });
    assert.equal(res.status, 200, `"before today" must be expressible without a literal date: ${JSON.stringify(res.body)}`);
    assert.ok(spec.id);
  },
  "re-review-cadence": async (spec, cleanup) => {
    const { suiteId } = await makeSuite(uniqueName(`Bc${spec.id}Cad`), cleanup);
    const res = await apiJson<{ id?: string }>("/api/v1/schedules", { method: "POST", body: JSON.stringify({ name: uniqueName("BcMonthly"), cadence: "monthly", targetType: "suite", targetId: suiteId }) });
    if (res.body?.id) cleanup.track(`/api/v1/schedules/${res.body.id}`);
    assert.equal(res.status, 201, `a monthly cadence must be accepted: ${JSON.stringify(res.body)}`);
  },
  "pentest-evidence-in-pack": async (spec, cleanup) => {
    const { suiteId } = await makeSuite(uniqueName(`Bc${spec.id}Pt`), cleanup);
    const pack = await apiJson<Record<string, unknown>>(`/api/v1/test-suites/${suiteId}/evidence`);
    assert.equal(pack.status, 200);
    assert.ok("pentest" in pack.body, `the evidence pack must carry a pentest section; keys are ${Object.keys(pack.body).join(", ")}`);
  },
  "fix-tag-labels": async (spec, cleanup) => {
    const fix: CaseSpec = { ...spec, fields: { ClOrdID: { type: "string" }, LastQty: { type: "number", format: "decimal" }, AllocQty: { type: "number", format: "decimal" }, SettlDate: { type: "string", format: "date" } }, required: ["ClOrdID"] };
    const scheme = await importScheme(fix, "Fix");
    cleanup.track(`/api/v1/message-types/${scheme.msgType}`, false);
    const label = (await fieldsOf(scheme.msgType)).find((f) => f.id === "ClOrdID")?.label ?? "";
    assert.ok(!/\bI D\b/.test(label), `ClOrdID must read as a business name, got "${label}"`);
  },
  "cross-message-allocation": async (spec, cleanup) => {
    const exec = await importScheme({ ...spec, fields: { cl_ord_id: { type: "string" }, last_qty: { type: "number", format: "decimal" } }, required: ["cl_ord_id"] }, "Exec");
    const alloc = await importScheme({ ...spec, fields: { cl_ord_id: { type: "string" }, alloc_qty: { type: "number", format: "decimal" } }, required: ["cl_ord_id"] }, "Alloc");
    cleanup.track(`/api/v1/message-types/${exec.msgType}`, false);
    cleanup.track(`/api/v1/message-types/${alloc.msgType}`, false);
    const res = await apiJson<{ data?: { problems?: string[] } }>("/api/v1/rules/preview", {
      method: "POST",
      body: JSON.stringify({
        category: "fraud", severity: "high", messageTypeCode: alloc.msgType,
        condition: { kind: "compare", path: { xpath: "/alloc_qty", fieldId: "alloc_qty" }, operator: "ne", otherPath: { xpath: "/last_qty", fieldId: "last_qty" } },
      }),
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data?.problems, [], "an allocation rule must be able to compare with the linked execution report's LastQty");
  },
  // The deterministic sequence-gap proof used by sit/cases/129-capital-markets-concentration-rule-gaps:
  // a count aggregate grouped on a boolean field must find a real concentration in 20 generated
  // messages (pigeonhole), and the live Validate path must report the same number the
  // sequence-aware engine computes from the identical batch.
  "cross-message-sequence": async (spec, cleanup) => {
    const code = uniqueName(`BC${spec.id}SEQ`).toUpperCase().slice(0, 40);
    const type = await apiJson<{ code: string }>("/api/v1/message-types", {
      method: "POST",
      body: JSON.stringify({ code, name: `SIT case ${spec.id} sequence gap`, familyCode: "banking", version: "1.0", format: "json", fields: [
        { id: "partyBucket", label: "Party bucket", type: "boolean", required: true },
        { id: "reference", label: "Reference", type: "string", required: true },
      ] }),
    });
    assert.equal(type.status, 200, JSON.stringify(type.body));
    cleanup.track(`/api/v1/message-types/${type.body.code}`, false);
    const condition = { kind: "aggregate", function: "count", groupBy: [{ fieldId: "partyBucket" }], window: { type: "sliding", length: "P1Y", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 5 };
    const rule = await apiJson<RuleRow>("/api/v1/rules", { method: "POST", body: JSON.stringify({ name: uniqueName(`BC${spec.id}SeqRule`), category: "aml", severity: "high", condition, messageTypeCode: type.body.code }) });
    assert.equal(rule.status, 200, JSON.stringify(rule.body));
    cleanup.track(`/api/v1/rules/${rule.body.id}`);
    const live = await apiJson<{ triggered: number }>(`/api/v1/rules/${rule.body.id}/validate`, { method: "POST", body: JSON.stringify({ messageTypeCode: type.body.code, count: 20, seed: rule.body.id }) });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    const messages = generateBatch(type.body.code, [{ fieldKey: "partyBucket", dataType: "boolean" }, { fieldKey: "reference", dataType: "string" }] as never, { batchNumber: "B-VAL", count: 20, seed: rule.body.id });
    const catalog = fieldCatalogFromMessageType({ fields: [{ id: "partyBucket", type: "boolean" }, { id: "reference", type: "string" }] } as never);
    const spec2 = { condition: condition as never, catalog };
    assert.equal(messages.filter((m) => evaluateRuleOnMessage(spec2, { fields: m.payload }).value === true).length, 0, "judged one message at a time, a count of 5 can never be reached");
    const correct = evaluateRuleOnSequence(spec2, messages.map((m) => ({ fields: m.payload }))).filter((o) => o.value === true).length;
    assert.ok(correct > 0, "the batch genuinely holds a concentration the sequence-aware engine finds");
    assert.equal(live.body.triggered, correct, `Validate reported ${live.body.triggered} hits for a batch holding ${correct}`);
  },
};

// ------------------------------------------------------------------------------------------------
// The registration entry point
// ------------------------------------------------------------------------------------------------
export function registerBankingCase(spec: CaseSpec) {
  const cleanup = cleanupRegistry();
  after(() => cleanup.run());
  const tag = uniqueName("");
  const id = spec.id;
  const st = stepMapOf(spec);
  let scheme: SchemeResult | undefined;
  const ensureScheme = async (): Promise<SchemeResult> => {
    if (!scheme) {
      scheme = await importScheme(spec, tag);
      cleanup.track(`/api/v1/message-types/${scheme.msgType}`, false);
    }
    return scheme;
  };

  test(`BC${id}-1 (step ${st.schema}) the case ${id} scheme imports with all ${Object.keys(spec.fields).length} fields, business-readable labels and the required flags`, async () => {
    const imported = await ensureScheme();
    assert.equal(imported.fieldCount, Object.keys(spec.fields).length);
    assert.equal(imported.findings.length, 0, "a well-formed scheme raises no findings");
    const fields = await fieldsOf(imported.msgType);
    for (const key of Object.keys(spec.fields)) {
      const row = fields.find((f) => f.id === key);
      assert.ok(row, `field ${key} must be browsable in the message type`);
      assert.equal(row.label, expectedLabel(key), `${key} reads as a business name`);
      assert.equal(row.required, spec.required.includes(key), `${key} required flag`);
    }
  });

  test(`BC${id}-1b (step ${st.schema}, adversarial) a scheme with no fields is refused, not registered as an empty type`, async () => {
    const msgType = uniqueName(`Bc${id}Empty`);
    const res = await apiJson("/api/v1/schemas", {
      method: "POST",
      body: JSON.stringify({ name: msgType, fileName: `${msgType}.json`, content: JSON.stringify({ $schema: "http://json-schema.org/draft-07/schema#", title: msgType, type: "object", properties: {} }), overrideMsgType: msgType }),
    });
    assert.equal(res.status, 422, `an empty scheme must be refused: ${res.status} ${JSON.stringify(res.body)}`);
  });

  test(`BC${id}-2 (steps ${st.rules}) every rule the case authors is accepted on its own scheme, kept in review, and previews with no unresolved field`, async () => {
    const imported = await ensureScheme();
    const startedAt = Date.now();
    for (const rule of spec.rules) {
      const row = await storeRule(rule, imported.msgType, `${tag}${rule.key}`);
      cleanup.track(`/api/v1/rules/${row.id}`);
      assert.equal(row.status, "in_review", `${rule.key}: a new rule starts in review`);
      assert.deepEqual(plain(row.condition_json), plain(parseCondition(rule.condition)), `${rule.key}: the stored condition is the canonical form of what was sent`);
      const preview = await apiJson<{ data: { explanation: string; problems: string[] } }>("/api/v1/rules/preview", {
        method: "POST", body: JSON.stringify({ condition: rule.condition, category: rule.category, severity: rule.severity, messageTypeCode: imported.msgType }),
      });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.deepEqual(preview.body.data.problems, [], `${rule.key}: every field resolves on the scheme`);
      assert.ok(preview.body.data.explanation.length > 10, `${rule.key}: the rule reads back as a sentence`);
    }
    // KAN-2480: emitDomainEvent persists to application_events, read through GET /api/v1/events (the audit_events
    // table behind GET /api/v1/audit answered zero biz.rule.created rows on the baseline stack).
    const events = await apiJson<{ data: Array<{ eventCode?: string; occurredAt?: string; actor?: { userId?: string } }> }>("/api/v1/events?class=business&limit=500");
    assert.equal(events.status, 200, JSON.stringify(events.body));
    const recent = (events.body.data || []).filter((e) => e.eventCode === "biz.rule.created" && new Date(String(e.occurredAt)).getTime() >= startedAt - 2000);
    assert.ok(recent.length >= spec.rules.length, `expected ${spec.rules.length} biz.rule.created audit rows since this case started, saw ${recent.length}`);
    assert.ok(recent[0]?.actor?.userId, "the audit row names an actor");
  });

  test(`BC${id}-2b (steps ${st.rules}, adversarial) a rule naming a field the scheme does not have, a number test on a text field, or a duplicate name is refused`, async () => {
    const imported = await ensureScheme();
    const textField = Object.entries(spec.fields).find(([, f]) => f.type === "string" && !f.format)?.[0] ?? "";
    const post = (name: string, condition: unknown) => apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
      method: "POST", body: JSON.stringify({ name, category: "aml", severity: "high", messageTypeCode: imported.msgType, condition }),
    });
    const unknown = await post(`${uniqueName("BcUnknown")}`, { kind: "field_equals", field: "no_such_field", value: "x" });
    assert.equal(unknown.status, 422, JSON.stringify(unknown.body));
    assert.match(JSON.stringify(unknown.body), /is not a field on/i);
    const wrongType = await post(`${uniqueName("BcWrongType")}`, { kind: "amount_gte", field: textField, value: 10 });
    assert.equal(wrongType.status, 422, JSON.stringify(wrongType.body));
    assert.match(JSON.stringify(wrongType.body), /not a type amount_gte can compare numerically/i);
    const first = spec.rules[0] as RuleSpec;
    const name = `${uniqueName("BcDup")}`;
    const made = await apiJson<RuleRow>("/api/v1/rules", { method: "POST", body: JSON.stringify({ name, category: first.category, severity: first.severity, messageTypeCode: imported.msgType, condition: first.condition }) });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    cleanup.track(`/api/v1/rules/${made.body.id}`);
    const dup = await post(name, first.condition);
    assert.equal(dup.status, 409, `a duplicate rule name must be refused: ${dup.status} ${JSON.stringify(dup.body)}`);
  });

  for (const rule of spec.rules.filter((r) => r.canvas)) {
    test(`BC${id}-3 (step ${st.review}) ${rule.key}: ${rule.seeds.length} seeded scenarios on Rule Canvas, every positive fires and every clean one stays silent, boundary included`, async () => {
      const first = await simulate(rule, (rule.seeds[0] as RuleSpec["seeds"][number]).payload);
      assert.deepEqual(plain(first.condition), plain(parseCondition(rule.condition)), "the canvas compiles to the same condition the rule stores");
      for (const seed of rule.seeds) {
        const out = await simulate(rule, seed.payload);
        assert.equal(out.simulation.fired, seed.fires, `${seed.label}: ${JSON.stringify(seed.payload)}`);
      }
    });
  }

  test(`BC${id}-4 (checkpoint, adversarial) the author cannot approve their own composite rule; a distinct reviewer can, with a reason`, async () => {
    const imported = await ensureScheme();
    const rule = spec.rules.find((r) => r.key === spec.checkpoint) as RuleSpec;
    const made = await storeRule(rule, imported.msgType, `${tag}mc`);
    cleanup.track(`/api/v1/rules/${made.id}`);
    const before = await apiJson<{ data: { etag: string } }>(`/api/v1/rules/${made.id}`);
    const staged = await apiJson<{ data: { etag: string } }>(`/api/v1/rules/${made.id}/transitions`, {
      method: "POST", headers: { "if-match": before.body.data.etag }, body: JSON.stringify({ transition: "stage", environment: "lab" }),
    });
    assert.equal(staged.status, 200, JSON.stringify(staged.body));
    const current = await apiJson<{ data: { etag: string } }>(`/api/v1/rules/${made.id}`);
    const self = await apiJson(`/api/v1/rules/${made.id}/transitions`, {
      method: "POST", headers: { "if-match": current.body.data.etag }, body: JSON.stringify({ transition: "activate", environment: "lab", reason: "self-approving my own rule" }),
    });
    assert.notEqual(self.status, 200, "the maker-checker gate must refuse a same-actor approval");
    assert.match(JSON.stringify(self.body).toLowerCase(), /maker|checker|author cannot/, JSON.stringify(self.body));
    const admin = await loginAs(ENV.username, ENV.password);
    assert.equal(admin.status, 200, "setup: the SIT operator must sign in to create a second actor");
    if (!admin.token) throw new Error("setup: admin login reported 200 but returned no token");
    const reviewer = await secondActor(admin.token, `bc${id}${tag}`.toLowerCase().slice(0, 24));
    try {
      const activate = async (reason: string) => {
        const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/rules/${made.id}`);
        return apiAs(reviewer.token, `/api/v1/rules/${made.id}/transitions`, {
          method: "POST", headers: { "if-match": fresh.body.data.etag }, body: JSON.stringify({ transition: "activate", environment: "lab", reason }),
        });
      };
      const noReason = await activate("   ");
      assert.notEqual(noReason.status, 200, "an approval with no reason is refused even from a different actor");
      const promoted = await activate(`Named reviewer sign-off for case ${id}'s composite rule`);
      assert.equal(promoted.status, 200, `a distinct reviewer can activate: ${JSON.stringify(promoted.body)}`);
    } finally {
      await reviewer.cleanup();
    }
  });

  test(`BC${id}-5 (step ${st.dataset}) a dataset holds the case's seeded scenarios beside a generated batch, and malformed or duplicate messages are refused`, async () => {
    const seeds = spec.rules.flatMap((r) => r.seeds.map((s) => ({ rule: r.key, seed: s })));
    assert.ok(seeds.length > 0 && seeds.length <= 50, "the seeded scenario set fits one 50-message request");
    const root = uniqueName(`Bc${id}Ds`);
    const datasetId = await makeDataset(`${root} dataset`, 10);
    cleanup.track(`/api/v1/datasets/${datasetId}`);
    const messages = seeds.map(({ rule, seed }, i) => ({ name: `${root}-${i}-${rule}`, format: "json", content: JSON.stringify(seed.payload) }));
    const stored = await apiJson<{ stored: number }>(`/api/v1/datasets/${datasetId}/messages`, { method: "POST", body: JSON.stringify({ messages }) });
    assert.equal(stored.status, 200, JSON.stringify(stored.body));
    assert.equal(stored.body.stored, seeds.length);
    const listed = await apiJson(`/api/v1/datasets/${datasetId}/messages`);
    assert.equal(rowsOf(listed.body).length, 10 + seeds.length, "the generated batch and every seeded scenario are held");
    assert.ok(JSON.stringify(listed.body).includes(Object.keys((seeds[0] as (typeof seeds)[number]).seed.payload)[0] as string), "the seeded content carries the case's own field names");
    const malformed = await apiJson(`/api/v1/datasets/${datasetId}/messages`, { method: "POST", body: JSON.stringify({ messages: [{ name: `${root}-bad`, format: "json", content: "{not json" }] }) });
    assert.equal(malformed.status, 422, `a malformed JSON message must be refused: ${JSON.stringify(malformed.body)}`);
    const duplicate = await apiJson(`/api/v1/datasets/${datasetId}/messages`, { method: "POST", body: JSON.stringify({ messages: [{ name: `${root}-0-${(seeds[0] as (typeof seeds)[number]).rule}`, format: "json", content: "{}" }] }) });
    assert.equal(duplicate.status, 422, `a duplicate message name must be refused: ${JSON.stringify(duplicate.body)}`);
  });

  test(`BC${id}-6 (steps ${st.run}, ${st.evidence}) a regression suite lists in the evidence pack, and a ${spec.channel}-channel run reports one delivery per message`, async () => {
    const root = uniqueName(`Bc${id}Su`);
    const { caseId, suiteId, suiteName } = await makeSuite(root, cleanup);
    const pack = await apiJson<{ suite?: { name?: string }; cases: Array<{ id: string }> }>(`/api/v1/test-suites/${suiteId}/evidence`);
    assert.equal(pack.status, 200, JSON.stringify(pack.body));
    assert.equal(pack.body.suite?.name, suiteName, "the pack names this suite");
    assert.ok(pack.body.cases.some((c) => c.id === caseId), "the pack lists the suite's test case");
    const run = await apiJson<{ runId: string }>("/api/v1/runs", { method: "POST", body: JSON.stringify({ messageTypeCode: STD_TYPE, channel: spec.channel, count: 5, seed: root }) });
    assert.ok(run.status === 200 || run.status === 202, `the run must be accepted: ${run.status} ${JSON.stringify(run.body)}`);
    const deliveries = await apiJson(`/api/v1/runs/${run.body.runId}/deliveries`);
    assert.equal(deliveries.status, 200, JSON.stringify(deliveries.body));
    const rows = rowsOf(deliveries.body);
    assert.equal(rows.length, 5, "one delivery record per generated message");
    const expected = await expectedDeliveryStatus(spec.channel);
    for (const d of rows) assert.equal(d.status, expected, `${spec.channel} delivery status (${d.detail ?? "no detail"})`);
  });

  for (const gap of spec.gaps) registerGap(spec, gap, cleanup);
}

function registerGap(spec: CaseSpec, gap: GapSpec, cleanup: ReturnType<typeof cleanupRegistry>) {
  const executor = GAP_EXECUTORS[gap.key];
  if (!executor) throw new Error(`no gap executor for ${gap.key}`);
  test(
    `BC${spec.id}-G-${gap.key} (step ${gap.step}, GAP, needs-product, ${gap.ref.split(" ")[0]}) ${gap.title}`,
    { todo: gap.todo },
    async () => executor(spec, cleanup),
  );
}

/** Case 021 step 7: the suite goes on a recurring Schedule. Only once/hourly/daily/weekly exist. */
export function registerSchedule(spec: CaseSpec) {
  const cleanup = cleanupRegistry();
  after(() => cleanup.run());
  test(`BC${spec.id}-7 (step ${stepMapOf(spec).evidence}) the regression suite can be put on a weekly Schedule, and an unknown cadence is refused`, async () => {
    const { suiteId } = await makeSuite(uniqueName(`Bc${spec.id}Sch`), cleanup);
    const name = uniqueName(`Bc${spec.id}Weekly`);
    const made = await apiJson<{ id: string; cadence: string; target_type: string; target_id: string }>("/api/v1/schedules", {
      method: "POST", body: JSON.stringify({ name, cadence: "weekly", targetType: "suite", targetId: suiteId }),
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    cleanup.track(`/api/v1/schedules/${made.body.id}`);
    assert.deepEqual([made.body.cadence, made.body.target_type, made.body.target_id], ["weekly", "suite", suiteId]);
    const bad = await apiJson("/api/v1/schedules", { method: "POST", body: JSON.stringify({ name: uniqueName("BcBadCadence"), cadence: "fortnightly", targetType: "suite", targetId: suiteId }) });
    assert.equal(bad.status, 422, `an unknown cadence must be refused: ${JSON.stringify(bad.body)}`);
  });
}

/** Case 029 step 8: the holiday-peak rehearsal as a Data Feeder plan (compute-only preview). */
export function registerFeederPlan(spec: CaseSpec) {
  const feeder = spec.feederPlan;
  if (!feeder) throw new Error("registerFeederPlan needs spec.feederPlan");
  const cleanup = cleanupRegistry();
  after(() => cleanup.run());
  const body = (datasetId: string, spikes: unknown) => JSON.stringify({
    name: uniqueName(`Bc${spec.id}Feeder`), datasets: [{ datasetId, weight: 100 }], repeatCount: feeder.messageCount / 10, sendOrder: "sequential",
    windowStart: feeder.windowStart, windowEnd: feeder.windowEnd, pacing: { mode: "fixed", intervalSeconds: 1 }, spikes, seed: 7,
  });
  test(`BC${spec.id}-8 (step 8) a holiday-peak spike plan puts a proportionally denser burst inside the spike hour and reports the peak minute`, async () => {
    const datasetId = await makeDataset(uniqueName(`Bc${spec.id}FeedDs`), 10);
    cleanup.track(`/api/v1/datasets/${datasetId}`);
    const res = await apiJson<{ plan: { summary: { messageCount: number; spikes: Array<{ startMinute: number; endMinute: number; multiplier: number; messages: number }>; peakPerMinute: { count: number } } } }>(
      "/api/v1/data-feeders/plan", { method: "POST", body: body(datasetId, feeder.spikes) },
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const s = res.body.plan.summary;
    assert.equal(s.messageCount, feeder.messageCount);
    const spike = s.spikes[0] as (typeof s.spikes)[number];
    const spikeMinutes = spike.endMinute - spike.startMinute;
    const windowMinutes = (Date.parse(feeder.windowEnd) - Date.parse(feeder.windowStart)) / 60000;
    const spikeRate = spike.messages / spikeMinutes;
    const restRate = (s.messageCount - spike.messages) / (windowMinutes - spikeMinutes);
    assert.ok(spikeRate > restRate * (spike.multiplier - 1), `spike ${spikeRate.toFixed(1)}/min vs trickle ${restRate.toFixed(1)}/min`);
    assert.ok(s.peakPerMinute.count >= Math.floor(spikeRate), "the reported peak minute is at least the spike's own rate");
  });
  test(`BC${spec.id}-8b (step 8, adversarial) a spike multiplier above the limit and a spike that starts after the window are refused`, async () => {
    const datasetId = await makeDataset(uniqueName(`Bc${spec.id}FeedBad`), 10);
    cleanup.track(`/api/v1/datasets/${datasetId}`);
    const tooHigh = await apiJson("/api/v1/data-feeders/plan", { method: "POST", body: body(datasetId, [{ startMinute: 60, endMinute: 120, multiplier: 51 }]) });
    assert.equal(tooHigh.status, 422, JSON.stringify(tooHigh.body));
    const late = await apiJson("/api/v1/data-feeders/plan", { method: "POST", body: body(datasetId, [{ startMinute: 241, endMinute: 300, multiplier: 5 }]) });
    assert.equal(late.status, 422, JSON.stringify(late.body));
  });
}
