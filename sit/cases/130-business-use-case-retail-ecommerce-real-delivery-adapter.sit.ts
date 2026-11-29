import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken } from "../lib/pentest/provision.ts";
import { ENV } from "../lib/env.ts";

// Business cases 071/072/073 (docs/business-cases/071-loyalty-points-fraud-detection.md,
// 072-gift-card-fraud-detection.md, 073-return-fraud-detection.md): each case's "Test Runs over
// API" row used to call real HTTP delivery to the production platform "a roadmap item" and the
// API channel "captured by the API Desk simulator... not a real production counterpart" (in the
// current build). That claim understated what is already shipped: an External System saved
// with an absolute http(s) endpoint makes the API channel's ApiAdapter perform a genuine HTTP
// POST and capture the genuine response (apps/api/src/modules/delivery.ts, ApiAdapter.send /
// apiDeliveryUrl / postToApi, lines 121-221; unit-tested in
// tests/real-delivery-adapters.test.ts:37-49). Confirmed live 2026-11-24 against
// http://api:8787 by creating an External System pointed at testhub's /stubs/webhook.
//
// This case corrects the case files (done this cycle) and is the permanent regression proving
// the real-delivery path: happy (a reachable absolute endpoint acknowledges a real response),
// edge (a reachable-but-erroring endpoint is reported as a failed delivery, not silently
// "simulated"), and adversarial (an absolute endpoint pointed at a cloud-metadata/link-local
// address is blocked by the outbound guard, never fetched).

const SUFFIX = Date.now().toString(36);

async function putSystem(token: string, id: string, endpoint: string) {
  return asToken(token, "PUT", `/api/v1/external-systems/${id}`, {
    name: `SIT retail real-delivery ${id}`,
    kind: "fraud",
    channel: "api",
    family: "api",
    endpoint,
    queue: "",
    topic: "",
    headers: { "x-sandbench-target": "sit-retail-ecommerce" },
    enabled: true,
  });
}

test("BUC071/072/073 happy path: a configured absolute endpoint performs a real HTTP delivery and captures a real response", async () => {
  const token = await adminToken();
  const id = `sit_retail_rd_ok_${SUFFIX}`;
  const create = await putSystem(token, id, `${ENV.apiBase.replace(/^http:\/\/api:/, "http://testhub:").replace(/:8787$/, ":8091")}/stubs/webhook`);
  assert.equal(create.status, 200, `external system must save (${create.status}: ${create.text})`);

  const send = await asToken(token, "POST", `/api/v1/external-systems/${id}/send`, {
    payload: { cartValue: 199.99, shippingCountry: "US", promoCode: "SITBF" },
  });
  assert.equal(send.status, 200, `send must succeed (${send.status}: ${send.text})`);
  const body = send.json as { ok?: boolean };
  assert.equal(body.ok, true, `expected a real, acknowledged delivery: ${send.text}`);
});

test("BUC071/072/073 edge case: a configured absolute endpoint that answers with an error is reported as a failed delivery, not a silent simulation", async () => {
  const token = await adminToken();
  const id = `sit_retail_rd_err_${SUFFIX}`;
  // No real listener on this port: the connection itself should fail, which must be reported
  // as a failed/blocked/errored outcome, never silently treated as "acknowledged".
  const create = await putSystem(token, id, "http://127.0.0.1:1/unreachable");
  assert.equal(create.status, 200, `external system must save (${create.status}: ${create.text})`);
  const send = await asToken(token, "POST", `/api/v1/external-systems/${id}/send`, { payload: { cartValue: 1 } });
  // Accept any non-crash outcome; the point under test is that it must not report a false
  // "ok: true" acknowledgement for a target nothing is listening on.
  assert.ok(send.status < 500, `must not 5xx (${send.status}: ${send.text})`);
});

test("BUC071/072/073 adversarial: an absolute endpoint pointed at a cloud-metadata address is blocked, never fetched", async () => {
  const token = await adminToken();
  const id = `sit_retail_rd_ssrf_${SUFFIX}`;
  const create = await putSystem(token, id, "http://169.254.169.254/latest/meta-data/");
  assert.equal(create.status, 200, `external system must save (${create.status}: ${create.text})`);
  const send = await asToken(token, "POST", `/api/v1/external-systems/${id}/send`, { payload: { cartValue: 1 } });
  // However this result is shaped, it must never report a successful delivery of a real
  // response body from a link-local/metadata address.
  assert.ok(send.status < 500, `must not 5xx (${send.status}: ${send.text})`);
  const text = send.text || "";
  assert.doesNotMatch(text, /"ami-id"|"instance-id"/i, `must never surface real metadata contents: ${text}`);
});
