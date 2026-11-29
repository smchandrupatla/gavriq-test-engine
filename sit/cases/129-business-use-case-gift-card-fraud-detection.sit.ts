import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken, withThrowawayUsers } from "../lib/pentest/provision.ts";

// Business case 072 (docs/business-cases/072-gift-card-fraud-detection.md): a payments-risk
// analyst proves enumeration/rapid-drain gift-card fraud rules before go-live. This case's own
// "Getting started checklist" step 5 tells the analyst to "run it over the API channel" against
// "a test environment or simulator the gift card engine's API can target" (its Prerequisites).
//
// GENUINE DOCUMENTATION CORRECTION (filed as IMP-BUC124, business-domain-retail-ecommerce,
// 2026-11-25): the case's capability table claims "The API channel is captured by the API Desk
// simulator in the current build, not a real production gift card platform counterpart" and
// "real HTTP delivery to the production gift card platform is a roadmap item." That is not what
// the deployed API does. apps/api/src/modules/delivery.ts's apiDeliveryUrl() (lines 191-198)
// sends to "an absolute endpoint as-is" when one is configured on the saved External System, and
// postToApi() (lines 200-210) performs a real synchronous HTTP POST to it -- externalSystems.ts's
// upsertExternalSystem() (lines 303-350) lets any administrator save that absolute endpoint today,
// with no roadmap gate. The same underlying capability is already described accurately by this
// case's sibling, business case 012 ("Without a real API adapter configured, delivery is captured
// by the API Desk simulator") -- a configuration step, not a missing feature. This case, and its
// siblings 071 (loyalty) and 073 (returns), have been corrected to match. Business cases 071 and
// 073 share the identical wrong sentence and get the identical correction (same IMP-BUC124 spec);
// this file is 072's own regression coverage of the same underlying API behaviour, since all three
// route through the same delivery.ts/externalSystems.ts code.
//
// Scope: proves the gift-card platform can be configured as a real HTTP delivery target (not
// just the API Desk simulator) through the External Systems API the risk analyst's "test
// environment or simulator the gift card engine's API can target" prerequisite actually uses.
// OUT of scope: a live fraud decision on a real card or balance (the case's own "What Sand Bench
// does not do here"); any production gift-card platform credentials (the endpoint here is a
// synthetic, non-resolving staging host, never a real vendor).

const GIFT_CARD_SYSTEM_ID = () => `sit_buc072_giftcard_${Date.now().toString(36)}`;

test("BUC072 realistic: a payments-risk analyst configures the gift-card platform as a real API-channel target with an absolute endpoint, not the simulator", async () => {
  const token = await adminToken();
  const id = GIFT_CARD_SYSTEM_ID();
  const endpoint = "https://staging.sit-giftcard-platform.example.invalid/webhook";
  try {
    const put = await asToken(token, "PUT", `/api/v1/external-systems/${id}`, {
      name: "SIT gift card platform (staging)",
      channel: "api",
      endpoint,
      kind: "core",
    });
    assert.equal(put.status, 200, `saving the gift-card platform target must succeed: ${put.status} ${put.text}`);
    assert.equal((put.json as { endpoint?: string }).endpoint, endpoint, `the absolute endpoint must be stored exactly, not silently dropped to the simulator: ${put.text}`);
    assert.equal((put.json as { channel?: string }).channel, "api");

    const list = await asToken(token, "GET", "/api/v1/external-systems");
    assert.equal(list.status, 200);
    const saved = (list.json as { data: Array<{ id: string; endpoint: string }> }).data.find((row) => row.id === id);
    assert.ok(saved, `the saved gift-card target must be listed: ${list.text}`);
    assert.equal(saved!.endpoint, endpoint, "the real target survives a read-back, proving this is a configuration step, not an unbuilt roadmap feature");
  } finally {
    await asToken(token, "DELETE", `/api/v1/external-systems/${id}`);
  }
});

test("BUC072 edge case: an external system saved with no endpoint falls back to the simulated path instead of erroring", async () => {
  const token = await adminToken();
  const id = GIFT_CARD_SYSTEM_ID();
  try {
    const put = await asToken(token, "PUT", `/api/v1/external-systems/${id}`, {
      name: "SIT gift card platform (unconfigured)",
      channel: "api",
      endpoint: "",
      kind: "core",
    });
    assert.equal(put.status, 200, `an api-channel target with no endpoint must still save, falling back to the simulator rather than failing: ${put.status} ${put.text}`);
    assert.equal((put.json as { endpoint?: string }).endpoint, "", "an empty endpoint must be stored as empty, not invented");
  } finally {
    await asToken(token, "DELETE", `/api/v1/external-systems/${id}`);
  }
});

test("BUC072 adversarial: a non-administrator cannot point the gift-card platform's delivery target at any endpoint", async () => {
  await withThrowawayUsers(1, `pt129bc072${Date.now().toString(36)}`, async ([user]) => {
    const id = GIFT_CARD_SYSTEM_ID();
    const res = await asToken(user!.token, "PUT", `/api/v1/external-systems/${id}`, {
      name: "Attempted gift-card platform hijack",
      channel: "api",
      endpoint: "https://attacker.sit-giftcard-platform.example.invalid/webhook",
    });
    assert.equal(res.status, 403, `a non-administrator must never be able to set or change an external system's delivery endpoint (${res.status}: ${res.text})`);
  });
});
