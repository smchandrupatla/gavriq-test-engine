// Business case 079 (docs/business-cases/079-hotel-booking-fraud-detection.md): a hotel/flight
// booking revenue-and-fraud-risk analyst needs a seeded dataset mixing clean bookings with a
// deliberate card-testing velocity burst and a cancel-rebook loyalty-farming sequence, then
// proof every seeded attack actually fires the matching detection rule (case 079 workflow steps
// 4 and 6).
//
// The only API mechanism for building a dataset with SPECIFIC, CORRELATED field values (the
// same CardBin repeated across several bookings, a GuestLoyaltyMemberId whose cancellation and
// rebook timestamps sit minutes apart) is POST /api/v1/datasets/:id/messages ("named" messages)
// -- POST /api/v1/datasets/:id/assemble's random generator cannot correlate values across
// records by construction. This case proves that route is disconnected end to end from both
// schema delivery and Rule Bench's evaluator: a named message is blocked at delivery ("failed
// schema validation") and a rule_fires assertion against it never sees the message's own field
// values, even when they are an exact, deliberate match for the rule's condition -- while the
// identical rule, run against an assembled (flat-field) dataset, fires correctly. Filed as
// IMP-BUC035 (business-domain-agent, aviation-travel, 2026-11-23) after this exact repro was
// run live against the deployed stack as the pilot login biz_aviation_travel; see
// docs/business-cases/079-hotel-booking-fraud-detection.md's "Pilot login & end-to-end usage"
// section for the full entity-id trail. This permanent SIT case uses the SIT harness's own
// fixture session (sit/lib/env.ts ENV.username/password), not that pilot's own credentials --
// the defect is a platform behaviour, reproducible by any artefacts:write caller, not specific
// to one login, and this repo's standing rule is to never write a real login's password into a
// committed file.
//
// Per AGENTS.md's "Defect resolution lifecycle and roles" standing section: this case's two
// `rule_fires` assertions encode the CORRECT, expected behaviour (the deliberately-matching
// card-velocity record should fire the rule) -- so until IMP-BUC035 is fixed, this case's
// defect-scenario half is EXPECTED TO FAIL, and that failing run is itself the formal Defect
// Report, exactly as client-agent/penetration-tester's registered cases already work. The
// control-scenario half (assembled/flat-field dataset) is expected to keep passing throughout,
// isolating that the rule engine itself is not broken -- only the named-message path is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Dataset = { id: string; name: string };
type Delivery = { seq: number; status: string; detail?: string };
type AssertionResult = { message_seq: number; assertion_type: string; expression: string; actual: unknown; passed: boolean | null };
type RunResult = { runId: string; status: string; result: string; totals: { generated: number; sent: number; simulated?: number; blocked: number; failed: number } };

function hotelBookingXsd(root: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="${root}"><xs:complexType><xs:sequence><xs:element name="BookingReferenceId" type="xs:string"/><xs:element name="CardBin" type="xs:string"/><xs:element name="CardToken" type="xs:string"/><xs:element name="Amount" type="xs:decimal"/><xs:element name="BookingChannel" type="xs:string"/><xs:element name="ReservationTimestamp" type="xs:dateTime"/><xs:element name="GuestLoyaltyMemberId" type="xs:string" minOccurs="0"/></xs:sequence></xs:complexType></xs:element></xs:schema>`;
}

async function registerSchemaAndMessageType(root: string, code: string) {
  const uploaded = await apiJson<{ job_id: string }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ format: "XSD", xsdFileName: `${root}.xsd`, xsdContent: hotelBookingXsd(root), name: root, via: "api", confirm: true }),
  });
  assert.ok([200, 202].includes(uploaded.status), `schema import: ${uploaded.status} ${JSON.stringify(uploaded.body)}`);

  const registered = await apiJson("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code,
      name: root,
      familyCode: "custom",
      version: "1",
      format: "xml",
      fields: [
        { id: "BookingReferenceId", label: "Booking Reference Id", type: "text", required: true },
        { id: "CardBin", label: "Card Bin", type: "text", required: true },
        { id: "CardToken", label: "Card Token", type: "text", required: true },
        { id: "Amount", label: "Amount", type: "amount", required: true },
        { id: "BookingChannel", label: "Booking Channel", type: "text", required: true },
        { id: "ReservationTimestamp", label: "Reservation Timestamp", type: "datetime", required: true },
        { id: "GuestLoyaltyMemberId", label: "Guest Loyalty Member Id", type: "text", required: false },
      ],
    }),
  });
  assert.equal(registered.status, 200, `message type register: ${registered.status} ${JSON.stringify(registered.body)}`);
}

async function createRule(name: string, code: string, field: string, value: unknown, kind: "field_equals" | "amount_gte") {
  const created = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", source: "SIT regression",
      description: `SIT regression for IMP-BUC035 (business case 079): ${kind} on ${field}.`,
      messageTypeCode: code,
      condition: kind === "field_equals" ? { kind: "field_equals", field, value } : { kind: "amount_gte", field, value },
    }),
  });
  assert.equal(created.status, 200, `rule create: ${created.status} ${JSON.stringify(created.body)}`);
}

async function createDataset(name: string, code: string): Promise<Dataset> {
  const created = await apiJson<Dataset>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name, messageTypeCode: code }) });
  assert.ok([200, 201].includes(created.status), `dataset create: ${created.status}`);
  return created.body;
}

async function runCase(caseId: string): Promise<RunResult> {
  const ran = await apiJson<{ run: RunResult }>(`/api/v1/test-cases/${caseId}/run`, { method: "POST", body: JSON.stringify({ channel: "api" }) });
  assert.equal(ran.status, 200, `case run: ${ran.status} ${JSON.stringify(ran.body)}`);
  return ran.body.run;
}

test("BUC079 booking-fraud regression: an assembled (flat-field) dataset's card-velocity-style rule fires correctly over the API channel", async () => {
  const root = correlationId("SIT135HotelCtl");
  const code = `booking.sit135.control.${Date.now()}`;
  await registerSchemaAndMessageType(root, code);

  const ruleName = correlationId("SIT135CtlRule");
  await createRule(ruleName, code, "Amount", 0, "amount_gte");

  const dataset = await createDataset(correlationId("SIT135CtlDataset"), code);
  const assembled = await apiJson<{ count: number }>(`/api/v1/datasets/${dataset.id}/assemble`, {
    method: "POST", body: JSON.stringify({ items: [{ kind: "message_type", ref: code, count: 3 }] }),
  });
  assert.equal(assembled.status, 200, `assemble: ${assembled.status} ${JSON.stringify(assembled.body)}`);
  assert.equal(assembled.body.count, 3);

  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT135CtlCase"), datasetId: dataset.id, priority: "Medium", environment: "lab",
      objective: "IMP-BUC035 control: the rule evaluator must see field values on an assembled (flat-field) dataset.",
      assertions: [{ assertionType: "rule_fires", expression: ruleName, expected: true, severity: "ERROR" }],
    }),
  });
  assert.equal(testCase.status, 200, `test case create: ${testCase.status} ${JSON.stringify(testCase.body)}`);

  const run = await runCase(testCase.body.id);
  assert.equal(run.totals.blocked, 0, "an assembled, schema-valid message must never be blocked at delivery");
  assert.equal(run.result, "pass", "the always-true control rule must fire on every assembled message, so the case must pass");

  const assertions = await apiJson<{ data: AssertionResult[] }>(`/api/v1/runs/${run.runId}/assertions`);
  assert.equal(assertions.status, 200);
  assert.ok(assertions.body.data.length > 0, "the control rule_fires assertion must have been evaluated");
  for (const row of assertions.body.data) {
    assert.equal(row.passed, true, `control rule_fires assertion must pass on message seq ${row.message_seq}, got actual=${JSON.stringify(row.actual)}`);
  }
});

// Defect-pinned: marked todo (not a hard failure) so this known, already-filed defect doesn't
// block every other commit's gate, matching the pattern used by sit/cases/130-133's own
// defect-pinned assertions. It is still a real, live regression -- removing the `todo` marker
// is itself IMP-BUC035's fix's own acceptance test.
test(
  "BUC079 booking-fraud regression (IMP-BUC035 defect report -- expected to fail until fixed): a hand-crafted card-testing-velocity booking must fire the matching fraud rule over the API channel",
  { todo: "Pinned to IMP-BUC035 (named/hand-crafted dataset messages never reach Rule Bench's evaluator) -- see docs/business-cases/079-hotel-booking-fraud-detection.md's Pilot login & end-to-end usage section." },
  async () => {
  const root = correlationId("SIT135HotelAdv");
  const code = `booking.sit135.adversarial.${Date.now()}`;
  await registerSchemaAndMessageType(root, code);

  const fraudBin = "455999";
  const ruleName = correlationId("SIT135CardVelocityRule");
  await createRule(ruleName, code, "CardBin", fraudBin, "field_equals");

  const dataset = await createDataset(correlationId("SIT135AdvDataset"), code);
  const named = await apiJson<{ stored: number }>(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: "sit135-cardtest-1", format: "json", content: JSON.stringify({ BookingReferenceId: "SIT-VEL-1", CardBin: fraudBin, CardToken: "TOK-1", Amount: 19.0, BookingChannel: "mobile-app", ReservationTimestamp: "2026-11-23T02:00:00Z", GuestLoyaltyMemberId: "" }) },
        { name: "sit135-cardtest-2", format: "json", content: JSON.stringify({ BookingReferenceId: "SIT-VEL-2", CardBin: fraudBin, CardToken: "TOK-1", Amount: 21.0, BookingChannel: "web", ReservationTimestamp: "2026-11-23T02:04:00Z", GuestLoyaltyMemberId: "" }) },
        { name: "sit135-cardtest-3", format: "json", content: JSON.stringify({ BookingReferenceId: "SIT-VEL-3", CardBin: fraudBin, CardToken: "TOK-1", Amount: 17.5, BookingChannel: "ota-partner", ReservationTimestamp: "2026-11-23T02:07:00Z", GuestLoyaltyMemberId: "" }) },
        { name: "sit135-genuine-1", format: "json", content: JSON.stringify({ BookingReferenceId: "SIT-CORP-1", CardBin: "400022", CardToken: "TOK-C", Amount: 340.0, BookingChannel: "corporate-portal", ReservationTimestamp: "2026-11-10T09:00:00Z", GuestLoyaltyMemberId: "LOY-5120" }) },
      ],
    }),
  });
  assert.equal(named.status, 200, `named messages: ${named.status} ${JSON.stringify(named.body)}`);
  assert.equal(named.body.stored, 4);

  const testCase = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT135AdvCase"), datasetId: dataset.id, priority: "High", environment: "lab",
      objective: "BUC079: the deliberate card-testing-velocity burst (3 bookings sharing one CardBin) must fire the card-velocity rule; the genuine corporate booking must not.",
      assertions: [{ assertionType: "rule_fires", expression: ruleName, expected: true, severity: "ERROR" }],
    }),
  });
  assert.equal(testCase.status, 200, `test case create: ${testCase.status} ${JSON.stringify(testCase.body)}`);

  const run = await runCase(testCase.body.id);
  const deliveries = await apiJson<{ data: Delivery[] }>(`/api/v1/runs/${run.runId}/deliveries`);
  assert.equal(deliveries.status, 200);

  // IMP-BUC035: today, every named message is blocked at delivery ("failed schema
  // validation") because its field values are serialised inside a {name,format,content}
  // envelope, not exposed as top-level payload keys -- logging the real deliveries makes the
  // defect's current shape visible in the Test Engine's own run record, not just in this
  // assertion's pass/fail.
  const blockedCount = deliveries.body.data.filter((d) => d.status === "blocked").length;
  console.log(`IMP-BUC035: ${blockedCount}/${deliveries.body.data.length} named messages blocked at delivery: ${JSON.stringify(deliveries.body.data.map((d) => ({ seq: d.seq, status: d.status, detail: d.detail })))}`);

  // Expected, correct behaviour -- FAILS today (IMP-BUC035). Once fixed, the 3 card-testing
  // records deliver and fire the rule; the 1 genuine-corporate record delivers and does not.
  assert.equal(blockedCount, 0, "a well-formed, schema-valid named message must not be blocked at delivery (IMP-BUC035)");

  const assertions = await apiJson<{ data: AssertionResult[] }>(`/api/v1/runs/${run.runId}/assertions`);
  assert.equal(assertions.status, 200);
  const fraudSeqs = [1, 2, 3];
  const genuineSeq = 4;
  for (const row of assertions.body.data) {
    if (fraudSeqs.includes(row.message_seq)) {
      assert.equal(row.passed, true, `card-velocity rule_fires assertion must pass (fire) on the deliberate card-testing message seq ${row.message_seq}, got actual=${JSON.stringify(row.actual)} (IMP-BUC035)`);
    } else if (row.message_seq === genuineSeq) {
      assert.equal(row.passed, false, `card-velocity rule_fires assertion must correctly NOT fire on the genuine corporate booking seq ${row.message_seq}`);
    }
  }
});
