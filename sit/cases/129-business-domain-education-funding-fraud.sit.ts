// Business case 101 (education domain, business-domain-agent): K-12 per-pupil funding and
// attendance-inflation fraud detection rule testing.
//
// Walked as the state education-funding auditor persona against the live API (console web
// front end unreachable in this run; API verified directly, matching the pattern other
// business-domain sit cases use when only the api service is reachable). Proves:
//  - happy path: a custom education scheme (fundingClaimRecord fields) registers through the
//    Message Designer / Schema Register, and a claim-spike rule (amount_gte, the one leaf kind
//    the drag-and-drop Rule Canvas also supports) can be authored against it through the Rule
//    Bench rule API;
//  - edge case: a boundary amount_gte threshold of exactly 0 is accepted (a real, if unusual,
//    cap);
//  - adversarial/negative cases: (a) a condition naming a field that does not exist on the
//    scheme is rejected with a clear validation error (assertConditionMatchesMessageType,
//    detectionRules.ts), not silently saved as a rule that can never fire; (b) the same create
//    call without a session token is rejected.
//  - confirms live, the capability-gap finding filed as IMP-BUC062/031: the Rule Canvas's own
//    field palette never lists any field from this (or any non-payments) scheme, so the rule
//    above is only reachable through the Rule Bench API, never the Canvas screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, apiFetch } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

const suiteTag = `edu101_${Date.now()}`;

// DELETE /api/v1/rules/:id requires If-Match (confirmed live, 2026-11-24): fetch the rule's
// current etag first, best-effort -- a cleanup failure must never mask the real assertion.
async function cleanupRule(id: string | undefined) {
  if (!id) return;
  const current = await apiJson<{ data?: { etag?: string } }>(`/api/v1/rules/${id}`);
  if (current.status === 404) return;
  assert.equal(current.status, 200, `cleanup read for rule ${id} failed: HTTP ${current.status}`);
  const etag = current.body.data?.etag;
  assert.ok(etag, `cleanup read for rule ${id} did not return an etag`);
  const deleted = await apiFetch(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": etag } });
  assert.ok([200, 204, 404].includes(deleted.status), `cleanup delete for rule ${id} failed: HTTP ${deleted.status}`);
  const absent = await apiJson(`/api/v1/rules/${id}`);
  assert.equal(absent.status, 404, `cleanup did not remove rule ${id}`);
}

async function cleanupType(code: string) {
  const deleted = await apiJson(`/api/v1/message-types/${encodeURIComponent(code)}`, { method: "DELETE" });
  assert.ok([200, 204, 404].includes(deleted.status), `cleanup delete for message type ${code} failed: HTTP ${deleted.status}`);
  const absent = await apiJson(`/api/v1/message-types/${encodeURIComponent(code)}`);
  assert.equal(absent.status, 404, `cleanup did not remove message type ${code}`);
}

async function runWithTeardown(action: () => Promise<void>, teardowns: Array<() => Promise<void>>) {
  let failure: unknown;
  try {
    await action();
  } catch (error) {
    failure = error;
  }
  const cleanupErrors: unknown[] = [];
  for (const teardown of teardowns) {
    try {
      await teardown();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (failure && cleanupErrors.length) {
    throw new AggregateError([failure, ...cleanupErrors], "The test and its cleanup both failed");
  }
  if (failure) throw failure;
  if (cleanupErrors.length === 1) throw cleanupErrors[0];
  if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, "More than one cleanup failed");
}

async function createFundingType(label: string) {
  const tag = `${suiteTag}_${label}`;
  const typeCode = `sit.edu.fundingclaim.${tag}`;
  const created = await apiJson<{ data?: { id: string; etag: string } } & { id?: string; etag?: string }>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code: typeCode,
      name: `SIT education funding claim ${tag}`,
      fields: [
        { id: "schoolId", type: "text" },
        { id: "reportingPeriod", type: "text" },
        { id: "claimedADA", type: "number" },
        { id: "verifiedAttendanceDays", type: "number" },
        { id: "claimedAmount", type: "amount" },
        { id: "priorPeriodADA", type: "number" },
      ],
    }),
  });
  assert.equal(created.status, 200, `setup: message type create failed: ${JSON.stringify(created.body).slice(0, 300)}`);
  const type = created.body.data || created.body;
  assert.ok(type.id, "the new message type must get an id");
  return { id: type.id, typeCode, tag };
}

test("UC-businessCase101 | happy path: fundingClaimRecord scheme registers, and a claim-spike rule (amount_gte) is authored against it through the Rule Bench API", async () => {
  const fixture = await createFundingType("happy");
  let ruleId: string | undefined;
  await runWithTeardown(async () => {
    const rule = await apiJson<{ id?: string; data?: { id: string } }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `SIT claim-spike rule ${fixture.tag}`,
        category: "fraud",
        severity: "high",
        source: "Sanctions Core",
        description: "Flags a per-pupil funding claim whose claimedAmount exceeds the configured cap (business case 101).",
        messageTypeCode: fixture.typeCode,
        condition: { kind: "amount_gte", field: "claimedAmount", value: 50000 },
      }),
    });
    assert.ok([200, 201].includes(rule.status), `claim-spike rule create failed: ${JSON.stringify(rule.body).slice(0, 300)}`);
    ruleId = (rule.body as { id?: string }).id || (rule.body as { data?: { id: string } }).data?.id;
    assert.ok(ruleId, "the new rule must get an id");
  }, [() => cleanupRule(ruleId), () => cleanupType(fixture.typeCode)]);
});

test("UC-businessCase101 | edge case: a claim-spike rule with a boundary amount_gte threshold of exactly 0 is accepted", async () => {
  const fixture = await createFundingType("edge");
  let ruleId: string | undefined;
  await runWithTeardown(async () => {
    const rule = await apiJson<{ id?: string; data?: { id: string } }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `SIT boundary claim-spike rule ${fixture.tag}`,
        category: "fraud",
        severity: "high",
        source: "Sanctions Core",
        description: "Boundary case: amount_gte with a zero threshold.",
        messageTypeCode: fixture.typeCode,
        condition: { kind: "amount_gte", field: "claimedAmount", value: 0 },
      }),
    });
    assert.ok([200, 201].includes(rule.status), `boundary rule create failed: ${JSON.stringify(rule.body).slice(0, 300)}`);
    ruleId = (rule.body as { id?: string }).id || (rule.body as { data?: { id: string } }).data?.id;
  }, [() => cleanupRule(ruleId), () => cleanupType(fixture.typeCode)]);
});

test("UC-businessCase101 | adversarial: a condition naming a field absent from the scheme is rejected, not silently saved", async () => {
  const fixture = await createFundingType("unknown-field");
  let ruleId: string | undefined;
  await runWithTeardown(async () => {
    const rule = await apiJson<{ id?: string; data?: { id: string }; error?: { message?: string } }>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `SIT unknown-field rule ${fixture.tag}`,
        category: "fraud",
        severity: "high",
        source: "Sanctions Core",
        description: "Adversarial case: condition.field is not on the scheme.",
        messageTypeCode: fixture.typeCode,
        condition: { kind: "amount_gte", field: "ghostStudentCount", value: 1 },
      }),
    });
    ruleId = rule.body.id || rule.body.data?.id;
    assert.equal(rule.status, 422, `a condition field absent from the scheme must be rejected as validation, got ${rule.status}`);
    const message = JSON.stringify(rule.body);
    assert.match(message, /not a field on|unknown_field|ghostStudentCount/i, `the rejection should name the offending field: ${message.slice(0, 300)}`);
  }, [() => cleanupRule(ruleId), () => cleanupType(fixture.typeCode)]);
});

test("UC-businessCase101 | adversarial: creating a rule without a session token is rejected", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/rules`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `SIT no-auth rule ${suiteTag}`, category: "fraud", condition: { kind: "amount_gte", field: "claimedAmount", value: 1 } }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  assert.equal(res.status, 401, "an unauthenticated rule-create attempt must be rejected");
});

test("UC-businessCase101 | capability-gap confirmation (IMP-BUC062/031): the Rule Canvas field palette never lists any education-scheme field", async () => {
  const palette = await apiJson<{ data?: Array<{ kind: string; field?: string }>; kinds?: string[] }>("/api/v1/rules/canvas/palette");
  assert.equal(palette.status, 200);
  const fields = (palette.body.data || []).filter((e) => e.kind === "field").map((e) => e.field);
  for (const educationField of ["claimedADA", "verifiedAttendanceDays", "claimedAmount", "priorPeriodADA", "studentIdHash", "certifiedEffortPct", "payrollChargePct"]) {
    assert.ok(!fields.includes(educationField), `Rule Canvas palette must not (yet) list "${educationField}" -- if it does, IMP-BUC062/031 have been fixed and the business-case text should be updated back to reflect it`);
  }
  assert.deepEqual([...(palette.body.kinds || [])].sort(), ["amount_gte", "country_in", "field_equals"].sort(), "Rule Canvas leaf kinds are still fixed to the three legacy leaves -- no aggregate/compare chip, confirming the effort-mismatch and ADA-inflation rules cannot be drawn on the Canvas");
});

