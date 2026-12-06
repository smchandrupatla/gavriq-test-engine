/**
 * KAN-2461 (UC-connectionsKafka): the live status of the Kafka connection's Redpanda Console and broker proxy.
 * The state depends on what the stack under test has configured, so the case checks the shape and the rules that
 * always hold: administrators get an answer (never a 5xx) with a known state, no secret is in it, and an anonymous
 * caller is refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { adminToken } from "../lib/pentest/provision.ts";

const PATH = "/api/v1/external-systems/kafka/console-status";
const STATES = ["connected", "broker_unreachable", "console_unreachable", "broker_not_configured", "console_not_configured", "not_configured"];

test("an administrator reads a known state, the link and a reason per probe, and no credential", async () => {
  const res = await raw({ method: "GET", path: PATH, token: await adminToken() });
  assert.equal(res.status, 200, res.text);
  const data = (res.json as { data: { state: string; consoleUrl: string | null; console: { detail: string }; broker: { detail: string }; checkedAt: string } }).data;
  assert.ok(STATES.includes(data.state), `state ${data.state}`);
  assert.ok(data.console.detail && data.broker.detail, "each probe says why");
  assert.ok(!Number.isNaN(Date.parse(data.checkedAt)));
  if (data.consoleUrl) assert.ok(!/@/.test(data.consoleUrl), "the link carries no user name or password");
});

test("an anonymous caller gets 401", async () => {
  const res = await raw({ method: "GET", path: PATH });
  assert.equal(res.status, 401);
});
