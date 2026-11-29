import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// Test Coverage Guardian gap register and waivers (IMP-TCG010): the gap upsert, the waiver rules (reason,
// approver and a bounded expiry are required), the export the matrix builder reads, revoke and archive,
// and that every new route checks its own tcg scope (a key scoped to another resource is refused, as is a
// read-only key on a write). Everything it creates is archived or revoked at the end.

const BASE = "/api/v1/test-coverage";
const suffix = Math.random().toString(16).slice(2, 8);
const gapId = () => `ZZ-${randomBytes(5).toString("hex").toUpperCase()}`;
const DAY = 24 * 60 * 60 * 1000;

async function call(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any, etag: res.headers.get("etag") };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit tcg gaps ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

test("TCG-GAP1 a gap is upserted, waived with a reason and approver, exported for the matrix, revoked and archived", async () => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  let repoId = "";
  const id = gapId();
  try {
    const repo = await call(key.secret, "POST", `${BASE}/repos`, { name: `sit-gap-${suffix}` });
    assert.equal(repo.status, 201);
    repoId = repo.body.id;

    const batch = { repoId, cycleId: "sit", gaps: [{ id, component: "module:a.ts", technique: "S1", risk: 45, reason: "sit probe" }] };
    assert.deepEqual((await call(key.secret, "POST", `${BASE}/gaps`, batch)).body, { received: 1, created: 1, updated: 0, skipped: 0 });
    assert.deepEqual((await call(key.secret, "POST", `${BASE}/gaps`, { ...batch, gaps: [{ ...batch.gaps[0], risk: 50 }] })).body, { received: 1, created: 0, updated: 1, skipped: 0 }, "the same id refreshes, never duplicates");
    assert.equal((await call(key.secret, "POST", `${BASE}/gaps`, { repoId, gaps: [{ ...batch.gaps[0], id: "nope" }] })).status, 422);

    const listed = await call(key.secret, "GET", `${BASE}/gaps?repoId=${repoId}`);
    assert.equal(listed.body.total, 1);
    assert.equal(listed.body.data[0].risk, 50);
    assert.equal(listed.body.data[0].waiver, null);

    for (const bad of [{ reason: "", approver: "Pat" }, { reason: "r", approver: "" }, { reason: "r", approver: "Pat", expiresAt: new Date(Date.now() - DAY).toISOString() }, { reason: "r", approver: "Pat", expiresAt: new Date(Date.now() + 400 * DAY).toISOString() }]) {
      assert.equal((await call(key.secret, "POST", `${BASE}/waivers`, { gapId: id, ...bad })).status, 422, JSON.stringify(bad));
    }
    const granted = await call(key.secret, "POST", `${BASE}/waivers`, { gapId: id, reason: "accepted for the probe", approver: "Pat Owner" });
    assert.equal(granted.status, 201);
    const days = (Date.parse(granted.body.expiresAt) - Date.now()) / DAY;
    assert.ok(days > 89 && days < 91, `the default expiry is 90 days, got ${days}`);
    assert.equal(granted.body.approver, "Pat Owner");
    assert.equal((await call(key.secret, "POST", `${BASE}/waivers`, { gapId: id, reason: "again", approver: "x" })).status, 409, "one live waiver per gap");

    assert.equal((await call(key.secret, "GET", `${BASE}/gaps/${id}`)).body.waiver.id, granted.body.id);
    const exported = await call(key.secret, "GET", `${BASE}/waivers/export?repoId=${repoId}`);
    assert.deepEqual(exported.body.data.map((w: any) => [w.technique, w.component, w.approver]), [["S1", "module:a.ts", "Pat Owner"]]);

    assert.equal((await call(key.secret, "POST", `${BASE}/waivers/${granted.body.id}/revoke`, { reason: "x" })).status, 412, "If-Match is required");
    const revoked = await call(key.secret, "POST", `${BASE}/waivers/${granted.body.id}/revoke`, { reason: "risk is back" }, { "if-match": granted.etag as string });
    assert.equal(revoked.body.status, "revoked");
    assert.equal((await call(key.secret, "GET", `${BASE}/waivers/export?repoId=${repoId}`)).body.data.length, 0, "a revoked waiver is not exported");

    const gap = await call(key.secret, "GET", `${BASE}/gaps/${id}`);
    assert.equal((await call(key.secret, "POST", `${BASE}/gaps/${id}/archive`, undefined, { "if-match": gap.etag as string })).body.status, "archived");
    assert.equal((await call(key.secret, "POST", `${BASE}/waivers/sweep`, {})).status, 200);
  } finally {
    if (repoId) await call(key.secret, "POST", `${BASE}/repos/${repoId}/archive`, undefined, { "if-match": (await call(key.secret, "GET", `${BASE}/repos/${repoId}`)).etag ?? "" });
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
});

test("TCG-GAP2 every gap and waiver route refuses anonymous calls and keys without the route's own tcg scope", async () => {
  const routes: Array<[string, string, "tcg:read" | "tcg:write"]> = [
    ["GET", `${BASE}/gaps`, "tcg:read"], ["POST", `${BASE}/gaps`, "tcg:write"], ["GET", `${BASE}/gaps/ZZ-0000000000`, "tcg:read"], ["PUT", `${BASE}/gaps/ZZ-0000000000`, "tcg:write"],
    ["POST", `${BASE}/gaps/ZZ-0000000000/archive`, "tcg:write"], ["GET", `${BASE}/waivers`, "tcg:read"], ["POST", `${BASE}/waivers`, "tcg:write"],
    ["GET", `${BASE}/waivers/export?repoId=x`, "tcg:read"], ["POST", `${BASE}/waivers/sweep`, "tcg:write"], ["GET", `${BASE}/waivers/x`, "tcg:read"],
    ["PUT", `${BASE}/waivers/x`, "tcg:write"], ["POST", `${BASE}/waivers/x/revoke`, "tcg:write"],
  ];
  const readOnly = await makeKey(["tcg:read"]);
  const writeOnly = await makeKey(["tcg:write"]);
  const unrelated = await makeKey(["catalogue:read"]);
  try {
    for (const [method, path, needs] of routes) {
      const body = method === "GET" ? undefined : {};
      assert.equal((await call(null, method, path, body)).status, 401, `${method} ${path} anonymous`);
      assert.equal((await call(unrelated.secret, method, path, body)).status, 403, `${method} ${path} with an unrelated scope`);
      const wrong = needs === "tcg:read" ? writeOnly : readOnly;
      assert.equal((await call(wrong.secret, method, path, body)).status, 403, `${method} ${path} with only the other tcg scope`);
    }
  } finally {
    for (const k of [readOnly, writeOnly, unrelated]) await apiJson(`/api/v1/api-keys/${k.id}`, { method: "DELETE" });
  }
});
