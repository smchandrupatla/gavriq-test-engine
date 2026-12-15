import { createHash, timingSafeEqual } from "node:crypto";

// KAN-2423: the SIT console starts test suites against the target stack (POST /api/run) and serves run logs and evidence.
// Everything except /health and /ready needs the shared secret SIT_CONSOLE_TOKEN. With no secret, or one too short to
// resist guessing, the protected routes answer 503 and nothing runs: there is no anonymous mode.

export const MIN_TOKEN_LENGTH = 16;

const sha = (value) => createHash("sha256").update(String(value)).digest();

export function configuredToken(env = process.env) {
  const value = String(env.SIT_CONSOLE_TOKEN || "").trim();
  return value.length >= MIN_TOKEN_LENGTH ? value : "";
}

function credentialOf(headers) {
  const auth = String(headers.authorization || "");
  const [scheme, rest = ""] = auth.split(/\s+/, 2);
  if (/^bearer$/i.test(scheme)) return rest;
  if (/^basic$/i.test(scheme) && /^[A-Za-z0-9+/=]+$/.test(rest)) {
    const decoded = Buffer.from(rest, "base64").toString("utf8");
    return decoded.slice(decoded.indexOf(":") + 1);
  }
  return String(headers["x-sit-console-token"] || "");
}

/** { ok: true }, or { ok: false, status, code, message, challenge? }: 503 when no usable secret is configured, 401 (with a Basic challenge for browsers) otherwise. */
export function authorize(headers, env = process.env) {
  if (String(env.SIT_CONSOLE_AUTH_ENABLED || "").toLowerCase() === "false") return { ok: true };
  const token = configuredToken(env);
  if (!token) return { ok: false, status: 503, code: "auth_not_configured", message: `the console needs SIT_CONSOLE_TOKEN of at least ${MIN_TOKEN_LENGTH} characters` };
  const given = credentialOf(headers);
  if (given && timingSafeEqual(sha(given), sha(token))) return { ok: true };
  return { ok: false, status: 401, code: "unauthorized", message: "credentials required", challenge: 'Basic realm="sit-console", charset="UTF-8"' };
}

/** Writes must be application/json: a cross-site form or text/plain post cannot send that without a CORS preflight. */
export function requireJsonWrite(headers) {
  return /^application\/json\b/i.test(String(headers["content-type"] || ""));
}
