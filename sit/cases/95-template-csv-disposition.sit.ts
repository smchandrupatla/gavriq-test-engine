import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { adminToken, asToken } from "../lib/pentest/provision.ts";

// System test: authenticated catalogue reader downloads a template CSV.
// Header injection is covered without mutating catalogue data by using a code
// that is not stored (404, no disposition) and the seeded message type (200).
//
// Identity note (IMP-RG001): identities.ts's acme-demo "reader" persona no longer exists since
// the product collapsed to one admin-managed tenant (2026-10-02) -- the admin session
// (sit/lib/pentest/provision.ts) is this suite's one working identity now.

test("template.csv rejects an unauthenticated download", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/template.csv`, {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(res.status, 401);
});

test("authenticated catalogue reader downloads template.csv as an attachment", async () => {
  const token = await adminToken();
  const res = await asToken(token, "GET", `/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/template.csv`);
  assert.equal(res.status, 200, res.text.slice(0, 200));
  const disposition = res.headers.get("content-disposition") || "";
  assert.match(disposition, /^attachment; filename="[^"]+\.csv"; filename\*=UTF-8''/);
  assert.equal(disposition.includes("\n"), false);
  assert.match(res.text, /test_case_number/);
});

test("a message type code with quote and CR cannot inject a second download header", async () => {
  const token = await adminToken();
  const hostile = 'pain"\r\nContent-Type: text/html';
  const res = await asToken(token, "GET", `/api/v1/message-types/${encodeURIComponent(hostile)}/template.csv`);
  assert.ok([400, 404, 422].includes(res.status), `expected validation or not-found, got ${res.status}`);
  const disposition = res.headers.get("content-disposition") || "";
  assert.equal(disposition.includes("\r"), false);
  assert.equal(disposition.includes("\n"), false);
  assert.doesNotMatch(disposition, /text\/html/);
  assert.doesNotMatch(res.text, /root:x:0:0/);
});
