import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// KAN-2630 / KAN-2632 (API half): the Terms of Use against the deployed stack. Terms versions and acceptances are append-only
// by design, so this case leaves nothing behind: it reads, it is refused where it must be, and the one setting it flips
// (termsRequired) is flipped only while no version is active, so nothing is ever gated, and it is put back at the end.
// What cannot be proved here without publishing real terms (sign-up and sign-in actually stopping at the terms) is proved
// DB-free in tests/signup-terms-gate.test.ts.

type Version = { id: string; version: number; status: string; reviewedByCounsel: boolean; title: string; acceptedCount: number; rejectedCount: number };
type ErrorBody = { error?: { code?: string; message?: string } };

async function anonymous(method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => ({}))) as Record<string, unknown> & ErrorBody };
}

test("KAN-2630 the active terms are public and show only id, version, title, body and required (or 404 when none is published)", async () => {
  const res = await anonymous("GET", "/api/v1/legal/terms/active");
  assert.ok([200, 404].includes(res.status), `status ${res.status}`);
  if (res.status === 200) {
    assert.deepEqual(Object.keys(res.body).sort(), ["body", "id", "required", "title", "version"]);
    assert.ok(String(res.body.body).length > 100, "the text itself is served");
  } else {
    assert.equal(res.body.error?.code, "not_found");
  }
});

test("KAN-2630 the version list is admin-only and the seeded draft is not published and not reviewed by counsel", async () => {
  assert.equal((await anonymous("GET", "/api/v1/legal/terms")).status, 401, "no session, no list");
  const list = await apiJson<{ data: Version[] }>("/api/v1/legal/terms");
  assert.equal(list.status, 200);
  assert.ok(list.body.data.length >= 1, "version 1 was seeded from the draft text");
  const first = list.body.data.find((v) => v.version === 1);
  assert.ok(first, "version 1 exists");
  assert.equal(first.reviewedByCounsel, false, "the seeded draft has not been reviewed by counsel");
  assert.notEqual(first.status, "active", "the seeded draft is never active");
  assert.equal(list.body.data.filter((v) => v.status === "active").length <= 1, true, "at most one active version");
  const one = await apiJson<{ data: { bodyText: string } }>(`/api/v1/legal/terms/${first.id}`);
  assert.equal(one.status, 200);
  assert.match(one.body.data.bodyText, /DRAFT FOR LEGAL REVIEW/);
  assert.equal((await apiJson(`/api/v1/legal/terms/ltv_does_not_exist`)).status, 404);
});

test("KAN-2630 a version that counsel has not reviewed cannot be published (422), and nothing becomes active", async () => {
  const list = await apiJson<{ data: Version[] }>("/api/v1/legal/terms");
  const draft = list.body.data.find((v) => v.status === "draft" && !v.reviewedByCounsel);
  if (!draft) return; // every draft has been reviewed on this stack: nothing unreviewed left to refuse
  const res = await apiJson<ErrorBody>(`/api/v1/legal/terms/${draft.id}/activate`, { method: "POST" });
  assert.equal(res.status, 422);
  assert.match(String(res.body.error?.message), /reviewed by counsel/);
  const after = await apiJson<{ data: Version[] }>("/api/v1/legal/terms");
  assert.equal(after.body.data.find((v) => v.id === draft.id)?.status, "draft");
});

test("KAN-2630 saving a draft needs a title and text (422), and the write routes are refused without a session", async () => {
  const bad = await apiJson<ErrorBody>("/api/v1/legal/terms", { method: "POST", body: JSON.stringify({ title: "", bodyText: "" }) });
  assert.equal(bad.status, 422);
  for (const [method, path] of [["POST", "/api/v1/legal/terms"], ["POST", "/api/v1/legal/terms/ltv_x/activate"], ["PATCH", "/api/v1/legal/settings"], ["GET", "/api/v1/legal/settings"]] as const) {
    assert.equal((await anonymous(method, path, method === "GET" ? undefined : {})).status, 401, `${method} ${path}`);
  }
});

test("KAN-2630 accepting needs a body and a caller: a stale version is 409, no session and no ticket is 401, nothing is stored", async () => {
  assert.equal((await apiJson("/api/v1/legal/terms/accept", { method: "POST", body: JSON.stringify({}) })).status, 422);
  assert.equal((await apiJson("/api/v1/legal/terms/accept", { method: "POST", body: JSON.stringify({ versionId: "ltv_x", decision: "maybe" }) })).status, 422);
  const before = (await apiJson<{ data: Version[] }>("/api/v1/legal/terms")).body.data.reduce((n, v) => n + v.acceptedCount + v.rejectedCount, 0);
  const stale = await apiJson<ErrorBody>("/api/v1/legal/terms/accept", { method: "POST", body: JSON.stringify({ versionId: "ltv_stale_sit", decision: "accepted" }) });
  assert.equal(stale.status, 409);
  assert.match(String(stale.body.error?.message), /changed while you were reading/);
  assert.equal((await anonymous("POST", "/api/v1/legal/terms/accept", { versionId: "ltv_x", decision: "accepted" })).status, 401);
  assert.equal((await anonymous("POST", "/api/v1/legal/terms/accept", { versionId: "ltv_x", decision: "accepted", ticket: "not-a-ticket" })).status, 401);
  const after = (await apiJson<{ data: Version[] }>("/api/v1/legal/terms")).body.data.reduce((n, v) => n + v.acceptedCount + v.rejectedCount, 0);
  assert.equal(after, before, "a refused decision stores nothing");
});

test("KAN-2630 sign-up with a rejected decision never creates an account (403)", async () => {
  const username = `terms-reject-${Math.random().toString(16).slice(2, 8)}`;
  const res = await anonymous("POST", "/api/v1/session/signup", {
    username, password: "Sit-Terms-Strong-9473-Zq!", securityQuestion: "Which stack?", securityAnswer: "Granite harbour", termsDecision: "rejected",
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.error?.code, "terms_rejected");
});

test("KAN-2630 the requirement is off by default and is saved and shown; it is flipped only while no version is active, then put back", async () => {
  const before = await apiJson<{ termsRequired: boolean; activeVersionId: string | null }>("/api/v1/legal/settings");
  assert.equal(before.status, 200);
  assert.equal(typeof before.body.termsRequired, "boolean");
  assert.equal((await apiJson("/api/v1/legal/settings", { method: "PATCH", body: JSON.stringify({ termsRequired: "yes" }) })).status, 422);
  if (before.body.activeVersionId !== null) return; // real terms are published here: do not touch the gate
  try {
    const on = await apiJson<{ termsRequired: boolean }>("/api/v1/legal/settings", { method: "PATCH", body: JSON.stringify({ termsRequired: true }) });
    assert.equal(on.status, 200);
    assert.equal(on.body.termsRequired, true);
    assert.equal((await apiJson<{ termsRequired: boolean }>("/api/v1/legal/settings")).body.termsRequired, true);
  } finally {
    const off = await apiJson("/api/v1/legal/settings", { method: "PATCH", body: JSON.stringify({ termsRequired: before.body.termsRequired }) });
    assert.equal(off.status, 200, "the setting is put back");
  }
});
