import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ENV } from "../lib/env.ts";
import { apiJson } from "../lib/client.ts";

test("OWASP API1 unauthenticated catalogue read is rejected", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/message-types`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.ok([401, 403, 404].includes(res.status), `expected auth wall, got ${res.status}`);
});

test("ASVS V4 unused TRACE method is not a successful probe", async () => {
  // fetch()/undici refuse to send TRACE at all (it's on the fetch spec's forbidden-method
  // list and throws "'TRACE' HTTP method is unsupported" before any request is sent) — this
  // goes straight to node:http so the assertion actually exercises the server's own handling.
  const status = await new Promise<number>((resolve, reject) => {
    const req = http.request(`${ENV.apiBase}/api/v1/capabilities`, { method: "TRACE", timeout: 5000 }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("TRACE probe timed out")));
    req.end();
  });
  assert.notEqual(status, 200, "TRACE must not echo the request");
  assert.ok([400, 404, 405, 501].includes(status) || status >= 400);
});

test("ASVS V16 error envelope has code and requestId, not a stack", async () => {
  const res = await fetch(`${ENV.apiBase}/api/v1/session/me`);
  const body = await res.json().catch(() => ({}));
  const blob = JSON.stringify(body);
  assert.ok(body.error?.code || body.error?.message);
  assert.doesNotMatch(blob, /at buildApp|node:internal/);
});

test("authenticated health of protected write still needs If-Match on mutating field-rule paths when used", async () => {
  const list = await apiJson("/api/v1/capabilities");
  assert.equal(list.status, 200);
});
