import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// Test Coverage Guardian ingest API (IMP-TCG006): the round trip a dev-side agent performs with a
// key scoped to tcg:read / tcg:write, refusal without a session or the scope, and the scope gate
// on routes that are not Test Coverage routes. Everything it creates is removed at the end
// (the repository is archived, which is its delete; the key is revoked).

const BASE = "/api/v1/test-coverage";
const suffix = Math.random().toString(16).slice(2, 8);

async function call(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any, etag: res.headers.get("etag") };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit tcg ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

const cell = (component: string, technique: string, state: string, needsReview = false) => ({ component, technique, state, reason: "sit probe", evidence: [{ path: "tests/probe.test.ts", line: 3, sha: "abc1234", note: "n" }], needsReview });

test("TCG-ING1 a key scoped to tcg:read and tcg:write ingests a cycle and the matrix reads back", async (t) => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  let repoId = "";
  try {
    const repo = await call(key.secret, "POST", `${BASE}/repos`, { name: `sit-probe-${suffix}`, remote: "https://example.test/probe.git" });
    assert.equal(repo.status, 201);
    repoId = repo.body.id;
    assert.equal((await call(key.secret, "POST", `${BASE}/repos`, { name: `SIT-PROBE-${suffix}` })).status, 409, "a repository name is unique per tenant");

    const { body: started, status } = await call(key.secret, "POST", `${BASE}/repos/${repoId}/cycles`);
    assert.equal(status, 201);
    const cycleId = started.cycleId as string;
    const chunk = { cells: [cell("module:a.ts", "L1", "Covered"), cell("module:b.ts", "L1", "Gap", true), cell("module:c.ts", "B1", "Partial")] };
    assert.deepEqual((await call(key.secret, "PUT", `${BASE}/repos/${repoId}/cycles/${cycleId}/cells`, chunk)).body, { received: 3, stored: 3 });
    assert.deepEqual((await call(key.secret, "PUT", `${BASE}/repos/${repoId}/cycles/${cycleId}/cells`, chunk)).body, { received: 3, stored: 0 }, "a retried chunk stores nothing twice");

    assert.equal((await call(key.secret, "GET", `${BASE}/repos/${repoId}/matrix`)).status, 404, "an unfinished cycle is invisible");
    const report = { sha: "0123456789abcdef", ref: "origin/main", scannedAt: new Date().toISOString(), catalog: { version: 1, techniques: [{ id: "L1" }, { id: "B1" }] }, components: [{ id: "module:a.ts", kind: "module", name: "a.ts", path: "a.ts", criticality: 3 }], notApplicable: [], honesty: {}, cellCount: 3 };
    assert.equal((await call(key.secret, "POST", `${BASE}/repos/${repoId}/cycles/${cycleId}/complete`, { ...report, cellCount: 4 })).status, 409, "a wrong cell count is refused");
    const done = await call(key.secret, "POST", `${BASE}/repos/${repoId}/cycles/${cycleId}/complete`, report);
    assert.equal(done.status, 201);
    assert.deepEqual([done.body.summary.overall.Covered, done.body.summary.overall.Partial, done.body.summary.overall.Gap, done.body.summary.overall.needsReview], [1, 1, 1, 1]);
    assert.equal((await call(key.secret, "POST", `${BASE}/repos/${repoId}/cycles/${cycleId}/complete`, report)).status, 409);
    assert.equal((await call(key.secret, "PUT", `${BASE}/repos/${repoId}/cycles/${cycleId}/cells`, chunk)).status, 409, "a completed cycle takes no more cells");

    const matrix = await call(key.secret, "GET", `${BASE}/repos/${repoId}/matrix?technique=L1`);
    assert.equal(matrix.status, 200);
    assert.equal(matrix.body.total, 2);
    assert.equal(matrix.body.cycle.id, cycleId);
    assert.equal((await call(key.secret, "GET", `${BASE}/repos/${repoId}/cycles`)).body.data.length, 1);

    // Another tenant's key can never be tested here (one tenant), so isolation is proved against the database in
    // tests/integration-test-coverage-guardian.test.ts.
    const archived = await call(key.secret, "POST", `${BASE}/repos/${repoId}/archive`, undefined, { "if-match": repo.etag as string });
    assert.equal(archived.body.status, "archived");
    assert.equal((await call(key.secret, "POST", `${BASE}/repos/${repoId}/cycles`)).status, 409, "an archived repository takes no new cycle");
    repoId = "";
  } finally {
    if (repoId) await call(key.secret, "POST", `${BASE}/repos/${repoId}/archive`, undefined, { "if-match": (await call(key.secret, "GET", `${BASE}/repos/${repoId}`)).etag ?? "" });
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
  void t;
});

test("TCG-ING2 anonymous calls get 401 and a key without the right tcg scope gets 403", async () => {
  for (const [method, path] of [["GET", `${BASE}/repos`], ["POST", `${BASE}/repos`], ["GET", `${BASE}/repos/x/matrix`], ["PUT", `${BASE}/repos/x/cycles/y/cells`]] as const) {
    assert.equal((await call(null, method, path, method === "GET" ? undefined : {})).status, 401, `${method} ${path} anonymous`);
  }
  const writeOnly = await makeKey(["tcg:write"]);
  const readOnly = await makeKey(["tcg:read"]);
  const unrelated = await makeKey(["catalogue:read"]);
  try {
    assert.equal((await call(writeOnly.secret, "GET", `${BASE}/repos`)).status, 403, "a write-only key cannot read");
    assert.equal((await call(readOnly.secret, "POST", `${BASE}/repos`, { name: `sit-denied-${suffix}` })).status, 403, "a read-only key cannot write");
    assert.equal((await call(unrelated.secret, "GET", `${BASE}/repos`)).status, 403, "a key for another scope cannot use these routes");
    assert.equal((await call(readOnly.secret, "GET", `${BASE}/repos`)).status, 200);
  } finally {
    for (const k of [writeOnly, readOnly, unrelated]) await apiJson(`/api/v1/api-keys/${k.id}`, { method: "DELETE" });
  }
});

// Routes a tcg-only key must not reach. The first group checks its own permission and is refused today;
// the second is let through today (IMP-SEC024 / KAN-1808) and stays a todo until that defect is fixed.
const REFUSED_TODAY: Array<[string, string]> = [["GET", "/api/v1/data-feeders"], ["GET", "/api/v1/datasets"], ["GET", "/api/v1/test-cases"], ["GET", "/api/v1/audit"], ["POST", "/api/v1/data-feeders"]];
const LET_THROUGH_TODAY: Array<[string, string]> = [["GET", "/api/v1/api-keys"], ["GET", "/api/v1/admin/users"], ["POST", "/api/v1/api-keys"]];

test("TCG-ING3 a tcg-only key is refused on routes that check their permission", async () => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  try {
    for (const [method, path] of REFUSED_TODAY) assert.equal((await call(key.secret, method, path, method === "GET" ? undefined : {})).status, 403, `${method} ${path}`);
  } finally {
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
});

test("TCG-ING4 a tcg-only key is refused on the API-key and user-list routes", { todo: "IMP-SEC024 / KAN-1808: a scoped key lists users and API keys and can mint an unrestricted key" }, async () => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  const minted: string[] = [];
  try {
    for (const [method, path] of LET_THROUGH_TODAY) {
      const res = await call(key.secret, method, path, method === "GET" ? undefined : { name: `sit-escalate-${suffix}` });
      if (res.body?.data?.id) minted.push(res.body.data.id);
      assert.equal(res.status, 403, `${method} ${path}`);
    }
  } finally {
    for (const id of minted) await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" });
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
});
