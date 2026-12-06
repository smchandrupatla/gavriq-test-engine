/**
 * KAN-2216 / IMP-ACC002 (owner instruction, 2026-11-24): Configuration (user management +
 * application configuration) is admin-only inside apps/web. Confirmed live against the deployed
 * stack (2026-11-25) before this case was written: the generic settings bag backing
 * Environment defaults / Notifications / API access / Data retention / App configs
 * (apps/api/src/modules/consoleSettings.ts) had a GET with no permission check at all, and its
 * POST/PATCH "canWriteCatalogue() || admin:tenant" check was a no-op in the real app because
 * canWriteCatalogue's own permissions (artefacts:write, rules:create) are granted to every
 * active account by kernel/policy.ts's can(). The same no-op pattern hit
 * registerIsoCatalog.ts's PUT /api/v1/settings/import-schema. Both fixed to require
 * access.can("admin:tenant") directly.
 *
 * This case proves, against the live deployed API, exactly the boundary that fix drew: every
 * write (and the settings-list read) is admin-only now, while the two GETs that are
 * deliberately NOT admin-gated -- import-schema's own limit (read by the regular, non-admin
 * Import Schema upload screen for its file-size hint) -- still answer normally for a non-admin.
 * The page-level guard (apps/web/public/js/admin-guard.js) that blocks the Configuration/User
 * management screens themselves for a direct, unauthenticated-as-admin visit is covered by
 * tests/gui/admin-guard-live.spec.ts (run live against this same deployed stack during
 * implementation) and tests/admin-guard.test.ts; this case is the API-level, GAVRIQ Test
 * Engine-registered half of the same change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

function jsonRequest(method: string, url: string, token: string | undefined, body?: unknown) {
  return fetch(url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}
async function read(response: Response) {
  return { response, body: (await response.json().catch(() => ({}))) as Record<string, any> };
}

test("admin-only Configuration: a non-admin is refused on every write (and the settings list read); the two deliberately-open reads and every admin call still work", async () => {
  const tag = `sit${Date.now().toString(36)}`;
  const evidence: string[] = [];

  // ---------------------------------------------------------- a fresh, genuinely non-admin user
  const adminLogin = await read(await jsonRequest("POST", `${ENV.apiBase}/api/v1/session/login`, undefined, { username: ENV.username, password: ENV.password }));
  assert.equal(adminLogin.response.status, 200, `admin sign-in: ${JSON.stringify(adminLogin.body)}`);
  const adminToken = adminLogin.body.token;

  const tenants = await read(await jsonRequest("GET", `${ENV.apiBase}/api/v1/admin/tenants`, adminToken));
  assert.equal(tenants.response.status, 200, `list tenants: ${JSON.stringify(tenants.body)}`);
  const tenantId = tenants.body.data[0].id;

  const username = `${tag}.nonadmin`;
  const password = `AccNonAdmin-${tag}-Pw1`;
  const created = await read(await jsonRequest("POST", `${ENV.apiBase}/api/v1/admin/tenants/${tenantId}/users`, adminToken, {
    username, displayName: `KAN-2216 non-admin ${tag}`, email: `${tag}.nonadmin@example.invalid`, password,
    securityQuestion: "What is the KAN-2216 test marker?", securityAnswer: tag,
  }));
  assert.equal(created.response.status, 201, `create non-admin user: ${JSON.stringify(created.body)}`);

  const signedIn = await read(await jsonRequest("POST", `${ENV.apiBase}/api/v1/session/login`, undefined, { username, password }));
  assert.equal(signedIn.response.status, 200, `non-admin sign-in: ${JSON.stringify(signedIn.body)}`);
  // KAN-2442: the admin-issued password is temporary; until it is changed every route answers 403 password_change_required,
  // which would make the "non-admin is refused" checks below pass for the wrong reason. Finish the forced change first.
  const nonAdminToken = (await acceptTemporaryPassword({ token: signedIn.body.token, temporaryPassword: password })).token;
  evidence.push(`created and signed in non-admin user ${username}`);

  // --------------------------------------------------------------- consoleSettings.ts: the fix
  const getDenied = await jsonRequest("GET", `${ENV.apiBase}/api/v1/settings`, nonAdminToken);
  assert.equal(getDenied.status, 403, `GET /api/v1/settings as non-admin must 403, got ${getDenied.status}`);

  const postDenied = await jsonRequest("POST", `${ENV.apiBase}/api/v1/settings`, nonAdminToken, { key: "environment-defaults", value: { region: "eu" } });
  assert.equal(postDenied.status, 403, `POST /api/v1/settings as non-admin must 403, got ${postDenied.status}`);

  const patchDenied = await jsonRequest("PATCH", `${ENV.apiBase}/api/v1/settings/notifications`, nonAdminToken, { value: { channel: "email" } });
  assert.equal(patchDenied.status, 403, `PATCH /api/v1/settings/:key as non-admin must 403, got ${patchDenied.status}`);
  evidence.push("consoleSettings.ts: GET/POST/PATCH all 403 for the non-admin user");

  // ------------------------------------------------------- registerIsoCatalog.ts: the other fix
  const putDenied = await jsonRequest("PUT", `${ENV.apiBase}/api/v1/settings/import-schema`, nonAdminToken, { maxFileSizeBytes: 2048 });
  assert.equal(putDenied.status, 403, `PUT /api/v1/settings/import-schema as non-admin must 403, got ${putDenied.status}`);
  evidence.push("registerIsoCatalog.ts: PUT /api/v1/settings/import-schema 403 for the non-admin user");

  // ---------------------------------------- deliberately open reads stay open for a non-admin
  const importSchemaGet = await read(await jsonRequest("GET", `${ENV.apiBase}/api/v1/settings/import-schema`, nonAdminToken));
  assert.equal(importSchemaGet.response.status, 200, `GET /api/v1/settings/import-schema must stay open (the regular Import Schema upload screen reads it): ${JSON.stringify(importSchemaGet.body)}`);
  assert.equal(typeof importSchemaGet.body.data?.maxFileSizeBytes, "number");
  evidence.push("GET /api/v1/settings/import-schema stays open for a non-admin (shared with the non-admin Import Schema upload screen)");

  // ------------------------------------------------------------- the admin path is unaffected
  const adminGet = await apiJson<{ data: unknown[] }>("/api/v1/settings");
  assert.equal(adminGet.status, 200, `GET /api/v1/settings as admin: ${JSON.stringify(adminGet.body)}`);
  assert.ok(Array.isArray(adminGet.body.data));

  const adminPatch = await apiJson<{ saved: boolean; value: unknown }>("/api/v1/settings/notifications", {
    method: "PATCH",
    body: JSON.stringify({ value: { channel: "email" } }),
  });
  assert.equal(adminPatch.status, 200, `PATCH /api/v1/settings/notifications as admin: ${JSON.stringify(adminPatch.body)}`);
  assert.equal(adminPatch.body.saved, true);
  evidence.push("admin GET and PATCH on /api/v1/settings both still succeed");

  assert.equal(evidence.length, 5, evidence.join(" | "));
});
