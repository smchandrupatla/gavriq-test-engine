/**
 * KAN-2428 (F8): the anonymous integration route POST /api/v1/inbound/events used to accept bodies up
 * to the API-wide 32 MiB and keep up to 200 of them in memory. Against the deployed API: a body over the
 * route's own limit is refused with 413 before it is parsed, with no session at all; a body under that
 * limit but over the per-event cap is refused with 413 and the stable code payload_too_large; an ordinary
 * simulator message is still accepted. Unit half: tests/inbound-body-limits.test.ts.
 * Skips the accepted-message and event-cap checks when the deployment requires the inbound key
 * (SBE_REQUIRE_INBOUND_KEY) and this run has none (SIT_INBOUND_KEY); the 413 check applies either way.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const ROUTE = `${ENV.apiBase}/api/v1/inbound/events`;
const inboundKey = process.env.SIT_INBOUND_KEY || "";

async function post(body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json", ...(inboundKey ? { "x-sbe-inbound-key": inboundKey } : {}), ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs * 3),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as { error?: { code?: string } } };
}

test("an anonymous body over the route limit is refused with 413", async () => {
  const res = await post({ channel: "mq", systemId: "ext_sit_413", payload: { blob: "x".repeat(300 * 1024) } });
  assert.equal(res.status, 413);
});

test("a body under the route limit but over the event cap is refused with payload_too_large", async (t) => {
  const probe = await post({ channel: "mq", systemId: "ext_sit_probe", payload: { ok: true } });
  if (probe.status === 401) { t.skip("this deployment requires the inbound key and SIT_INBOUND_KEY is not set"); return; }
  const res = await post({ channel: "mq", systemId: "ext_sit_cap", payload: { blob: "x".repeat(200 * 1024) } });
  assert.equal(res.status, 413);
  assert.equal(res.json.error?.code, "payload_too_large");
});

test("an ordinary simulator message is still accepted", async (t) => {
  const res = await post({ channel: "mq", systemId: "ext_sit_ok", systemName: "SIT limits probe", payload: { MsgId: "SIT-KAN-2428" } });
  if (res.status === 401) { t.skip("this deployment requires the inbound key and SIT_INBOUND_KEY is not set"); return; }
  assert.equal(res.status, 202);
});
