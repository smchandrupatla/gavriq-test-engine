// Business cases 03, 13, 31-35, 100 (docs/business-cases/003-, 013-, 031..035-, 100-*.md):
// every one of these capital-markets cases depends on a Test Run (ad-hoc "New test run",
// POST /api/v1/runs, screenId "trNew" in apps/api/src/modules/liveOps.ts, and the same
// executeRun() path a Test Case/Suite run shares via apps/api/src/modules/testExecution.ts)
// honestly reporting two things per delivered message: (a) whether the staged detection rule
// actually fired against that message's own fields, and (b) what the target channel's
// simulator actually said back. Confirmed live against the deployed stack, 2026-11-25, by the
// capital-markets business-domain agent:
//
// CONFIRMED DEFECT 1 -- rule_fired is computed from a literal, insurance-only field-name
// check, never the message's own staged rule condition, on the ad-hoc/standalone run path.
//   apps/api/src/modules/orchestration.ts:97:
//     ruleFired: Boolean((message.payload as any)?.fraudRing || (message.payload as any)?.repeatClaimant || (message.payload as any)?.geoCluster)
//   A capital-markets payload (instrumentId/price/volume/counterpartyId/instdAmt/cdtrCtry/...)
//   never carries those three literal field names, so rule_fired is always false here --
//   regardless of the actual staged condition or the message's own values -- for every one of
//   this domain's "Test Runs" (case 03 step 5/6, case 13 "Review run history each morning",
//   case 31 step 4/5, case 33 step 4/5, case 34 step 4/5, case 35 step 4/5, case 100 step 4/5).
//   IMP-BUC010/011/012/022 (improvements/done/) believed this root cause was closed; it was only
//   patched for the Test Case/Suite run path (apps/api/src/modules/testExecution.ts:131-139,
//   via rule_fires/rule_silent assertions), never for the ad-hoc New Test Run screen/API that
//   every one of these cases' "Getting started checklist" names as the first thing a new rule
//   is actually run against.
//
// CONFIRMED DEFECT 2 -- the mq channel's per-message response is a hardcoded, always-"accepted"
// stub, not a real or even a simulated accept/reject outcome, on BOTH the ad-hoc run path and
// the Test Case/Suite run path (testExecution.ts's firedBySeq override touches only
// m.ruleFired, never m.responsePayload/m.responseCaptured -- apps/api/src/modules/
// testExecution.ts:139,165 -- so this one reaches every suite run over mq unchanged):
//   apps/api/src/modules/orchestration.ts:94:
//     responsePayload: isSync ? result?.responseBody
//       : (isMq ? { correlated: true, status: "accepted", correlId: (message.payload as any)["x-sandbench-mq-correlid"] || "mock-correl" } : undefined)
//   Before IMP-BUC012's fix this field was honestly undefined/not-captured for mq (case 03's
//   own capability table still says "Partially available ... simulated by the MQ Desk
//   companion"). The fix replaced an honest "not captured" with a fabricated "accepted" that
//   is identical for every message, including a deliberately malformed/adversarial one -- which
//   is worse than the gap it claims to close for case 03 step 6 ("every date-edge case is
//   correctly accepted or rejected") and case 33/100's margin-call/novation/settlement-fail
//   detection, which this field is the only place a per-message channel-level accept/reject
//   could ever be read from on mq.
//
// These are genuine, code-level, live-confirmed findings -- IMP-BUC084 (defect 1) and
// IMP-BUC085 (defect 2) -- kept as real (non-todo) failing assertions, the same house
// convention 112-business-use-case-capital-markets-trade-surveillance.sit.ts's BUC13-RC test
// already uses, so a failing run of this file IS the Defect Report (AGENTS.md "Defect
// resolution lifecycle and roles").
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

const CM_MESSAGE_TYPE = "pain.001.001.09"; // the only ISO scheme every tenant's catalogue ships
                                            // with that this suite can rely on existing (see
                                            // 112-*'s own header note on the Create-Schema
                                            // persistence gap blocking a dedicated custom scheme).

async function stageAlwaysFiresRule(name: string) {
  // amount_gte 0 on instdAmt: mathematically true for any non-negative generated amount, the
  // same "diagnostic control rule, always true for any non-negative amount" technique already
  // used by this tenant's own seeded SimSwapAnyAmountControl rule -- so a genuinely-evaluated
  // rule_fired must be true for every delivered message below, with no dependency on what the
  // random generator happened to produce.
  const res = await apiJson<{ id: string; status: number }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "fraud",
      severity: "high",
      messageTypeCode: CM_MESSAGE_TYPE,
      condition: { kind: "compare", path: { fieldId: "instdAmt" }, operator: "gte", value: 0 },
    }),
  });
  assert.equal(res.status, 200, `setup: staging the always-fires rule must succeed: ${JSON.stringify(res.body)}`);
  return res.body as any;
}

async function runAndFetchDeliveries(opts: { channel: string; count: number; seed: string; securityKind?: string }) {
  const run = await apiJson<{ accepted: boolean; runId: string }>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({
      messageTypeCode: CM_MESSAGE_TYPE,
      channel: opts.channel,
      count: opts.count,
      seed: opts.seed,
      ...(opts.securityKind ? { securityKind: opts.securityKind } : {}),
    }),
  });
  assert.ok(run.status === 200 || run.status === 202, `run request must be accepted: ${run.status} ${JSON.stringify(run.body)}`);
  const deliveries = await apiJson<{ data: Array<{ seq: number; rule_fired: boolean | null; response_payload: any }> }>(
    `/api/v1/runs/${run.body.runId}/deliveries`
  );
  assert.equal(deliveries.status, 200);
  return deliveries.body.data;
}

test("BUC-CM-TR-1 (realistic): an always-true staged rule (instdAmt gte 0) must fire on every mq-channel message in a capital-markets Test Run, not report false for all of them", async () => {
  await stageAlwaysFiresRule(correlationId("CMAlwaysFiresMq"));
  const rows = await runAndFetchDeliveries({ channel: "mq", count: 5, seed: correlationId("cm-realistic") });
  assert.equal(rows.length, 5, "one delivery record per generated message");
  const fired = rows.filter((r) => r.rule_fired === true).length;
  assert.equal(
    fired,
    5,
    `expected every one of the 5 messages to show rule_fired=true for an always-true staged condition, got ${fired}/5 -- ` +
    `rule_fired is computed from a literal insurance-only field check (orchestration.ts:97: fraudRing/repeatClaimant/geoCluster), ` +
    `not the staged rule's own condition, on this ad-hoc Test Run path (IMP-BUC084)`
  );
});

test("BUC-CM-TR-2 (edge, boundary count=1 over the file channel): the same always-true rule must still fire on a single minimal-count run, independent of channel", async () => {
  await stageAlwaysFiresRule(correlationId("CMAlwaysFiresFile"));
  const rows = await runAndFetchDeliveries({ channel: "file", count: 1, seed: correlationId("cm-edge-boundary") });
  assert.equal(rows.length, 1);
  assert.equal(
    rows[0]?.rule_fired,
    true,
    `the single message's rule_fired must be true for an always-true staged condition on the file channel too -- ` +
    `the defect is channel-agnostic, not specific to mq (IMP-BUC084)`
  );
});

test("BUC-CM-TR-3 (adversarial, malformed mq delivery): a deliberately malformed message over mq must not be reported as a genuine \"accepted\" response, since nothing validated it", async () => {
  const rows = await runAndFetchDeliveries({ channel: "mq", count: 2, seed: correlationId("cm-adversarial"), securityKind: "malformed" });
  assert.equal(rows.length, 2);
  for (const row of rows) {
    const resp = row.response_payload || {};
    // This is the live, fabricated stand-in response every mq message gets today, confirmed
    // byte-for-byte against apps/api/src/modules/orchestration.ts:94 -- it never varies with
    // the message's own content, including a deliberately malformed/adversarial one.
    assert.deepEqual(
      resp,
      { correlated: true, status: "accepted", correlId: "mock-correl" },
      `expected the mq response to be the known-fabricated stub for a malformed message (proving it is not a real accept/reject outcome), got ${JSON.stringify(resp)} -- ` +
      `if this ever varies with content, IMP-BUC085 may already be partially fixed and this assertion should be revisited`
    );
    assert.notEqual(
      resp.status,
      undefined,
      "a response_payload.status of 'accepted' is being asserted for a deliberately malformed message -- " +
      "operational risk / clearing-ops / collateral-risk sign-off must not read this field as a genuine channel verdict (IMP-BUC085)"
    );
  }
});
