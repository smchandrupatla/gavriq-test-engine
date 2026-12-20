import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

// KAN-2422 (DB viewer) and KAN-2423 (SIT console): both sidecars used to answer every route without any credential. The
// DB viewer reads whole tables (password hashes, session and API-key hashes, audit) and can truncate them; the console
// starts the suites. Against the deployed stack: without the shared secret every route is refused (401, or 503 when the
// service has no secret configured; never data, never a run), with it the read paths work, and the add-connection and
// clear endpoints are off unless the operator enabled them. Skips cleanly when a service is not deployed or not reachable.
//
// The viewer is reached with SIT_DBVIEWER_TOKEN (or DBVIEWER_TOKEN) and the console with SIT_CONSOLE_TOKEN; with no token
// in this environment only the unauthenticated half runs.

const REFUSED = [401, 403, 503];

async function call<T = Record<string, unknown>>(base: string, path: string, init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(init.headers || {}) };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method: init.method || "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), redirect: "manual", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  // the caller names the shape it expects; a non-JSON body leaves null, as before
  return { status: res.status, text, json: json as T, challenge: res.headers.get("www-authenticate") || "" };
}

type ConsoleStatus = { lastRun?: { at?: unknown }; running?: unknown };

async function deployed(base: string, role: string) {
  try {
    const health = await call(base, "/health");
    return health.status === 200 && (health.json?.role === role || health.json?.service === role);
  } catch { return false; }
}

test("KAN-2422 the DB viewer refuses every route without the shared secret", async (t) => {
  if (!(await deployed(ENV.dbviewerBase, "dbviewer"))) return t.skip("db viewer is not deployed or not reachable");
  const health = await call(ENV.dbviewerBase, "/health");
  assert.deepEqual(Object.keys(health.json).sort(), ["role", "status"], "health must not describe the configured applications");
  const reads = ["/", "/api/apps", "/api/tables", "/api/tables?app=sandbench", "/api/rows?table=users&page_size=5", "/api/model", "/api/meta?table=users", "/api/export?table=users&format=csv", "/api/jobs", "/api/config"];
  for (const path of reads) {
    for (const token of [undefined, "not-the-secret"]) {
      const res = await call(ENV.dbviewerBase, path, { token });
      assert.ok(REFUSED.includes(res.status), `GET ${path} answered ${res.status}`);
      assert.doesNotMatch(res.text, /password_hash|totp|api_key|TRUNCATE|sandbench:|"data":\s*\[\s*\{/i, `GET ${path} leaked data`);
    }
  }
  for (const [path, body] of [["/api/apps", { application: "sit-probe", url: "postgres://probe@invalid.example/none" }], ["/api/apps/test", { id: "sandbench" }], ["/api/clear", { app: "sandbench", tables: ["public.sit_probe_never_exists"], confirm: "CLEAR" }], ["/api/jobs", { name: "probe", tables: [], confirm: "CLEAR" }]] as const) {
    const res = await call(ENV.dbviewerBase, path, { method: "POST", body });
    assert.ok(REFUSED.includes(res.status), `POST ${path} answered ${res.status}`);
  }
  if (ENV.dbviewerToken) {
    const res = await call(ENV.dbviewerBase, "/api/tables");
    assert.equal(res.status, 401, "with a secret configured an unauthenticated call is exactly 401");
    assert.match(res.challenge, /^Basic realm="dbviewer"/);
  }
});

test("KAN-2422 the DB viewer works for the operator with the secret and keeps clear and add-connection locked unless enabled", async (t) => {
  if (!(await deployed(ENV.dbviewerBase, "dbviewer"))) return t.skip("db viewer is not deployed or not reachable");
  if (!ENV.dbviewerToken) return t.skip("SIT_DBVIEWER_TOKEN is not set, so the authenticated half cannot run");
  const token = ENV.dbviewerToken;
  const apps = await call<{ data: Array<{ url: string }> }>(ENV.dbviewerBase, "/api/apps", { token });
  assert.equal(apps.status, 200);
  assert.ok(apps.json.data.length > 0);
  assert.ok(apps.json.data.every((row) => !/:[^:@/*]+@/.test(row.url)), "connection passwords stay masked");
  const tables = await call<{ data: unknown }>(ENV.dbviewerBase, "/api/tables?app=sandbench", { token });
  assert.equal(tables.status, 200);
  assert.ok(Array.isArray(tables.json.data));
  const config = await call<{ data: { clear_enabled: unknown; add_connection_enabled: unknown } }>(ENV.dbviewerBase, "/api/config", { token });
  assert.equal(config.status, 200);
  assert.equal(typeof config.json.data.clear_enabled, "boolean");
  assert.equal(typeof config.json.data.add_connection_enabled, "boolean");
  if (!config.json.data.add_connection_enabled) {
    const add = await call(ENV.dbviewerBase, "/api/apps", { method: "POST", token, body: { application: "sit-probe", url: "postgres://probe@invalid.example/none" } });
    assert.equal(add.status, 403);
  }
  if (!config.json.data.clear_enabled) {
    const clear = await call(ENV.dbviewerBase, "/api/clear", { method: "POST", token, body: { app: "sandbench", tables: ["public.sit_probe_never_exists"], confirm: "CLEAR" } });
    assert.equal(clear.status, 403);
  }
  const form = await call(ENV.dbviewerBase, "/api/clear", { method: "POST", token, headers: { "content-type": "text/plain" } });
  assert.equal(form.status, 415, "a write that is not application/json never reaches a handler");
});

test("KAN-2423 the SIT console supports the local anonymous mode and protects other deployments", async (t) => {
  if (!(await deployed(ENV.consoleBase, "sit-console"))) return t.skip("sit console is not deployed or not reachable");
  const anonymousCatalog = await call<{ data: unknown[] }>(ENV.consoleBase, "/api/cases");
  if (anonymousCatalog.status === 200) {
    assert.ok(anonymousCatalog.json.data.length >= 3, "local anonymous mode serves the case catalogue");
    const page = await call(ENV.consoleBase, "/");
    assert.equal(page.status, 200, "local anonymous mode opens the console without a browser credential prompt");
    assert.doesNotMatch(page.challenge, /Basic/i);
    return;
  }
  const before = ENV.consoleToken ? await call<ConsoleStatus>(ENV.consoleBase, "/api/status", { token: ENV.consoleToken }) : null;
  for (const [method, path] of [["POST", "/api/run"], ["GET", "/api/status"], ["GET", "/api/cases"], ["GET", "/api/runs"], ["GET", "/api/evidence"], ["GET", "/api/targets"], ["GET", "/api/specifications"], ["GET", "/"]] as const) {
    for (const token of [undefined, "not-the-secret"]) {
      const res = await call(ENV.consoleBase, path, { method, token, body: method === "POST" ? { suites: ["health"] } : undefined });
      assert.ok(REFUSED.includes(res.status), `${method} ${path} answered ${res.status}`);
      assert.doesNotMatch(res.text, /"running"|"lastRun"|"started"|<title>/i, `${method} ${path} leaked`);
    }
  }
  if (before) {
    assert.equal(before.status, 200);
    const after = await call<ConsoleStatus>(ENV.consoleBase, "/api/status", { token: ENV.consoleToken });
    assert.equal(after.json.lastRun?.at ?? null, before.json.lastRun?.at ?? null, "the refused calls did not start or finish a run");
    assert.equal(after.json.running, before.json.running);
    const unauth = await call(ENV.consoleBase, "/api/run", { method: "POST", body: { suites: ["health"] } });
    assert.equal(unauth.status, 401);
    assert.match(unauth.challenge, /^Basic realm="sit-console"/);
  }
});

test("KAN-2423 the SIT console serves its catalogue to the operator with the secret and refuses a non-JSON run request", async (t) => {
  if (!(await deployed(ENV.consoleBase, "sit-console"))) return t.skip("sit console is not deployed or not reachable");
  if (!ENV.consoleToken) return t.skip("SIT_CONSOLE_TOKEN is not set, so the authenticated half cannot run");
  const taxonomy = await call<{ types: unknown }>(ENV.consoleBase, "/api/taxonomy", { token: ENV.consoleToken });
  assert.equal(taxonomy.status, 200);
  assert.ok(Array.isArray(taxonomy.json.types));
  // an invalid selection is rejected before anything is started, so this never launches a suite
  const invalid = await call(ENV.consoleBase, "/api/run", { method: "POST", token: ENV.consoleToken, body: { files: ["does-not-exist"] } });
  assert.equal(invalid.status, 400);
  const form = await call(ENV.consoleBase, "/api/run", { method: "POST", token: ENV.consoleToken, headers: { "content-type": "text/plain" } });
  assert.equal(form.status, 415);
});
