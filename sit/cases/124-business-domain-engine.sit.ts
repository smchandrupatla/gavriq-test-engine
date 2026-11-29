import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// Agent Control Desk API (AGENTS.md "Business-domain agents"): the round trip a dev-side agent
// (the business-domain-engine container, deploy/agent-engine/) performs with a key scoped to
// bizdomain:read / bizdomain:write — settings, per-domain suspend/resume/run-now, run reporting —
// plus refusal without the scope. Everything it creates (the API key) is removed at the end; the
// settings/config rows it touches are left as the test leaves them (same tenant-scoped rows the
// Agent Control Desk screen itself reads, not throwaway fixtures to archive).

const BASE = "/api/v1/business-domain";
const suffix = Math.random().toString(16).slice(2, 8);

async function call(key: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit bizdomain ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

test("BIZ-ENG1 a bizdomain:read/write key reads the roster, suspends and resumes a domain, requests a run, and the engine can report a cycle", async (t) => {
  const key = await makeKey(["bizdomain:read", "bizdomain:write"]);
  try {
    const domains = await call(key.secret, "GET", `${BASE}/domains`);
    assert.equal(domains.status, 200);
    assert.ok(domains.body.data.length > 20, "the full industry roster is visible");
    const slug = domains.body.data[0].slug as string;

    const suspended = await call(key.secret, "PUT", `${BASE}/domains/${slug}`, { suspended: true });
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.suspended, true);

    const requested = await call(key.secret, "PUT", `${BASE}/domains/${slug}`, { runNow: true });
    assert.ok(requested.body.runNowRequestedAt, "runNow sets a timestamp");

    const ack = await call(key.secret, "POST", `${BASE}/domains/${slug}/run-ack`);
    assert.equal(ack.status, 200);
    assert.equal(ack.body.acknowledged, true);

    const reported = await call(key.secret, "POST", `${BASE}/runs`, {
      slug, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), exitCode: 0,
      findingsCount: 1, specsFiled: ["IMP-BUC900"], casesTouched: 1, testsWritten: 1,
    });
    assert.equal(reported.status, 201);
    assert.ok(reported.body.id, "the recorded run gets an id");

    const summary = await call(key.secret, "GET", `${BASE}/summary`);
    assert.equal(summary.status, 200);
    assert.ok(summary.body.findingsLast30Days >= 1);

    // leave the roster the way the next real cycle expects to find it
    await call(key.secret, "PUT", `${BASE}/domains/${slug}`, { suspended: false });

    assert.equal((await call(null, "GET", `${BASE}/domains`)).status, 401, "no key, no access");
    const readOnlyKey = await makeKey(["bizdomain:read"]);
    try {
      assert.equal((await call(readOnlyKey.secret, "PUT", `${BASE}/settings`, { intervalMinutes: 60 })).status, 403, "read-only scope cannot write");
    } finally {
      await apiJson(`/api/v1/api-keys/${readOnlyKey.id}`, { method: "DELETE" });
    }
    assert.equal((await call(key.secret, "PUT", `${BASE}/domains/not-a-real-domain`, { suspended: true })).status, 404);
  } finally {
    await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" });
  }
});
