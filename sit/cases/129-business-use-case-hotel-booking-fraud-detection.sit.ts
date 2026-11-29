// Business case 79 (docs/business-cases/079-hotel-booking-fraud-detection.md): a revenue &
// fraud risk manager proves a stolen-card booking-velocity rule and a cancel-rebook
// loyalty-farming rule against the live Rule Bench, before either governs a real chargeback
// dispute or loyalty-fraud review.
//
// Scoped to case 79's own "What Sand Bench does not do here": no live decline/admit decision
// is made here -- this proves the rule's own behaviour (DSL, FEEL, validation, storage) against
// the deployed API; it does not fire the rule against a timed sequence of real booking events
// (that needs a Test Run/Data Feeder with timestamped messages, out of scope for this file).
//
// Field-path substitution note (same convention as sit/cases/116-business-use-case-airline-pnr
// -booking-fraud-testing.sit.ts's PassengerName -> cdtrNm): the booking engine's own
// cardBin/loyaltyMemberId/propertyId fields are not yet usable as a published message type on
// this build (the Create message definition Publish defect documented in case 115/116's SIT
// files), so this case reuses pain.001.001.09's real, already-published field catalog --
// cdtrNm standing in for the card/device identifier a stolen-card velocity rule groups by, and
// instdAmt standing in for the cancel-rebook count a cancel-rebook rule compares against a
// threshold. The rule *shape* under test (aggregate/window velocity, threshold validation,
// deny-by-default) is identical either way; only the field names are borrowed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { raw } from "../lib/pentest/http.ts";

type Rule = { id: string; etag: string; name: string; condition_json?: Record<string, unknown> };
const created: Rule[] = [];

after(async () => {
  for (const rule of created) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

const TYPE = "pain.001.001.09";
// cardBin/device identifier a stolen-card velocity rule groups bookings by, across properties.
const CARD_OR_DEVICE = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" };
// cancelRebookCount stand-in -- a precomputed per-loyaltyMemberId count, compared with a plain
// threshold the way case 79 step 3 describes it ("amount_gte on cancelRebookCount"), not an
// aggregate node: the count itself is assumed already computed upstream of Sand Bench.
const CANCEL_REBOOK_COUNT = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", fieldId: "instdAmt" };

function cardVelocityCondition(thresholdCount: number, windowLength = "PT1H") {
  return {
    kind: "aggregate", function: "count", groupBy: [CARD_OR_DEVICE],
    window: { type: "sliding", length: windowLength, timezone: "UTC" },
    includeCurrent: true, operator: "gte", threshold: thresholdCount,
  };
}

test("BUC79-1 (realistic): a card/device booking-velocity rule across properties previews, saves and is attributable in Events & Audit", async () => {
  const name = correlationId("SitBuc79Velocity");

  const preview = await apiJson<{ data: { dsl: string; feel: string; sequence: boolean; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: cardVelocityCondition(3), category: "fraud", severity: "critical", nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  // bookingVelocity1h: 3-or-more bookings on one card/device within a sliding 1-hour window,
  // across whichever properties the card touches -- case 79 step 2's own wording.
  assert.match(preview.body.data.dsl, /count\(events\) where .* per .*Cdtr\/Nm over sliding PT1H \(UTC, including this event\) >= 3/);
  assert.equal(preview.body.data.sequence, true, "a velocity rule is judged over a sequence of bookings, not one booking in isolation");
  assert.deepEqual(preview.body.data.problems, []);

  const saved = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "critical", condition: cardVelocityCondition(3), nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  created.push(saved.body);

  const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(saved.body.id)}`);
  assert.equal(audit.status, 200);
  const rows = (audit.body as { data?: unknown[] }).data ?? [];
  assert.ok(Array.isArray(rows) && rows.length >= 1, "the card-velocity rule's creation must be a recorded, attributable audit event (case 79's 'Events & Audit trail' claim)");
});

test("BUC79-2 (realistic): a cancel-rebook threshold rule on a precomputed count saves as a plain compare, not an aggregate node", async () => {
  const name = correlationId("SitBuc79CancelRebook");
  const saved = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", messageTypeCode: TYPE, nullPolicy: "unknown",
      condition: { kind: "compare", path: CANCEL_REBOOK_COUNT, operator: "gte", value: 2 },
    }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  created.push(saved.body);
  assert.equal((saved.body.condition_json as { kind?: string })?.kind, "compare");
});

test("BUC79-3 (edge/boundary): a whole-number count threshold of exactly 0 is a valid aggregate boundary; a fractional count threshold is refused", async () => {
  // aggregate.threshold must be "0 or more" (apps/api/src/modules/ruleEngine/conditions.ts) --
  // 0 is the documented lower boundary, not a magic minimum of 1.
  const zeroThreshold = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: cardVelocityCondition(0), category: "fraud", severity: "low", nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(zeroThreshold.status, 200, `threshold 0 is the documented lower boundary and must be accepted: ${JSON.stringify(zeroThreshold.body)}`);

  // count() counts whole events, so a threshold of 2.5 "bookings" is nonsensical and must be
  // refused (conditions.ts: "aggregate count counts events, so the threshold must be a whole
  // number"), not silently floored or ceiled into a different rule than the one asked for.
  const fractionalThreshold = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition: cardVelocityCondition(2.5), category: "fraud", severity: "low", nullPolicy: "unknown", messageTypeCode: TYPE }),
  });
  assert.equal(fractionalThreshold.status, 422, `a fractional count threshold must be refused, not rounded: ${JSON.stringify(fractionalThreshold.body)}`);
  assert.match(JSON.stringify(fractionalThreshold.body), /whole number/);
});

test("BUC79-4 (adversarial/negative): an invalid window type, an unauthenticated save attempt, and a field path that could never match are all refused", async () => {
  const badWindow = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({
      category: "fraud", severity: "low", nullPolicy: "unknown", messageTypeCode: TYPE,
      condition: { kind: "aggregate", function: "count", groupBy: [CARD_OR_DEVICE], window: { type: "bogus", length: "PT1H", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 3 },
    }),
  });
  assert.equal(badWindow.status, 422, `an undefined window type must be refused, not silently defaulted: ${JSON.stringify(badWindow.body)}`);
  assert.match(JSON.stringify(badWindow.body), /window\.type must be sliding, tumbling, calendar/);

  // Deny-by-default (AGENTS.md "API is deny-by-default"): the fraud team's own rule-writing
  // API must not accept a save from a request carrying no session at all.
  const unauthenticated = await raw({ method: "POST", path: "/api/v1/rules", body: JSON.stringify({ name: correlationId("SitBuc79NoAuth"), category: "fraud", severity: "low", messageTypeCode: TYPE, condition: cardVelocityCondition(3), nullPolicy: "unknown" }) });
  assert.equal(unauthenticated.status, 401, `an unauthenticated card-velocity rule save must be refused: got ${unauthenticated.status}`);

  // A booking field path that resolves to nothing on the message type must be refused outright
  // (RW4's "could never match" rule, reproduced here for case 79's own field set rather than
  // re-derived from first principles).
  const ghostPath = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SitBuc79Ghost"), category: "fraud", severity: "low", messageTypeCode: TYPE,
      condition: { kind: "compare", path: { xpath: "/Document/CstmrCdtTrfInitn/NoSuchBookingField" }, operator: "exists" },
    }),
  });
  assert.equal(ghostPath.status, 422, JSON.stringify(ghostPath.body));
  assert.match(JSON.stringify(ghostPath.body), /could never match/);
});
