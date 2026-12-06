/**
 * KAN-2424 (F4): the web tier's /api/ proxy used to answer every request with
 * `Access-Control-Allow-Origin: <whatever Origin was sent>` plus `Access-Control-Allow-Credentials: true`,
 * so any website could be named as an allowed origin. Against the deployed web tier: an Origin that is
 * not in SBE_CORS_ALLOWED_ORIGINS gets no Allow-Origin and no Allow-Credentials, on a simple request and
 * on a preflight, while a same-origin console request keeps working. Unit and entrypoint half:
 * tests/web-cors-allowlist.test.ts. Skips only when the web tier is not reachable at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { ENV } from "../lib/env.ts";

const PROBE_ORIGIN = "https://sit-cors-probe.invalid";

type Answer = { status: number; headers: http.IncomingHttpHeaders };

/** node:http on purpose: it sends exactly the Origin header given, as a browser on another site would. */
function request(method: string, url: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === "https:" ? https : http;
    const req = lib.request(target, { method, headers, timeout: ENV.requestTimeoutMs }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

async function webReachable(): Promise<boolean> {
  try {
    return (await request("GET", `${ENV.webBase}/healthz`, {})).status === 200;
  } catch {
    return false;
  }
}

const apiUrl = `${ENV.webBase}/api/v1/capabilities`;

test("a foreign Origin gets no Allow-Origin and no Allow-Credentials from the web tier", async (t) => {
  if (!(await webReachable())) { t.skip(`web tier ${ENV.webBase} is not reachable`); return; }
  const answer = await request("GET", apiUrl, { origin: PROBE_ORIGIN });
  assert.equal(answer.status, 200, "the public capabilities route still answers");
  assert.notEqual(answer.headers["access-control-allow-origin"], PROBE_ORIGIN, "an arbitrary Origin is not reflected");
  assert.equal(answer.headers["access-control-allow-origin"], undefined);
  assert.notEqual(String(answer.headers["access-control-allow-credentials"] ?? "").toLowerCase(), "true");
});

test("a preflight from a foreign Origin is not granted", async (t) => {
  if (!(await webReachable())) { t.skip(`web tier ${ENV.webBase} is not reachable`); return; }
  const answer = await request("OPTIONS", `${ENV.webBase}/api/v1/session/login`, {
    origin: PROBE_ORIGIN,
    "access-control-request-method": "POST",
    "access-control-request-headers": "content-type",
  });
  assert.ok(answer.status < 500, `preflight answered (${answer.status})`);
  assert.equal(answer.headers["access-control-allow-origin"], undefined);
  assert.equal(answer.headers["access-control-allow-credentials"], undefined);
  assert.equal(answer.headers["access-control-allow-methods"], undefined);
});

test("the same-origin console request (its own Origin) still reaches the API", async (t) => {
  if (!(await webReachable())) { t.skip(`web tier ${ENV.webBase} is not reachable`); return; }
  const self = new URL(ENV.webBase).origin;
  const answer = await request("GET", apiUrl, { origin: self });
  assert.equal(answer.status, 200, "no CORS headers are needed for the page's own origin");
});
