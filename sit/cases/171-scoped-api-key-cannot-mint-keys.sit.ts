import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// KAN-2350 (UC-api-keys): an API key limited to results:read, or even to admin:clients, must not
// be able to create or rotate API keys (it used to receive an unscoped key, i.e. full membership
// permissions). Helper keys are created through the SIT session and revoked at the end.

const suffix = Math.random().toString(16).slice(2, 8);
const attemptName = `escalated-kan-2350-${suffix}`;

type ErrorBody = { error?: { code?: string; message?: string } };

async function withKey(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", "x-api-key": key },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as ErrorBody };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit kan-2350 ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

async function removeKey(id: string) {
  const res = await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" });
  assert.equal(res.status, 200, "the helper key is revoked");
}

test("KAN-2350 a results:read key gets 403 creating, listing and rotating API keys, and nothing is created", async () => {
  const key = await makeKey(["results:read"]);
  try {
    const mint = await withKey(key.secret, "POST", "/api/v1/api-keys", { name: attemptName });
    assert.equal(mint.status, 403);
    assert.equal(mint.body.error?.code, "forbidden");
    assert.equal((await withKey(key.secret, "GET", "/api/v1/api-keys")).status, 403);
    assert.equal((await withKey(key.secret, "POST", `/api/v1/api-keys/${key.id}/rotate`, {})).status, 403);
    const listed = await apiJson<{ data: Array<{ name: string }> }>("/api/v1/api-keys");
    assert.equal(listed.status, 200);
    assert.ok(!listed.body.data.some((k) => k.name === attemptName), "no key named like the attempt exists");
  } finally {
    await removeKey(key.id);
  }
});

test("KAN-2350 an admin:clients key is still refused creating and rotating API keys", async () => {
  const key = await makeKey(["admin:clients"]);
  try {
    assert.equal((await withKey(key.secret, "POST", "/api/v1/api-keys", { name: attemptName })).status, 403);
    assert.equal((await withKey(key.secret, "POST", `/api/v1/api-keys/${key.id}/rotate`, {})).status, 403);
    const listed = await apiJson<{ data: Array<{ name: string }> }>("/api/v1/api-keys");
    assert.ok(!listed.body.data.some((k) => k.name === attemptName), "no key named like the attempt exists");
  } finally {
    await removeKey(key.id);
  }
});
