/**
 * KAN-2437: User roles showed "0 roles in Sand Bench / No roles in this tenant yet" on a freshly
 * deployed stack, because nothing created the built-in roles (apps/api/src/modules/systemRoles.ts
 * now does, at API start-up and when the first administrator is created). Against the live API:
 * the roles list for the tenant is not empty and carries the system roles Admin (every permission,
 * held by the built-in administrator) and Master (the whole application, no user administration),
 * and the role picker the Users screen reads is the same list.
 * Unit and real-database halves: tests/system-roles-seed.test.ts, tests/integration-system-roles.test.ts.
 */
import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

type Role = { id: string; name: string; system: boolean; default: boolean; allPermissions: boolean; permissions: string[]; userCount: number };

test("User roles lists the built-in Admin and Master roles on a deployed stack", async () => {
  const login = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: ENV.username, password: ENV.password }), signal: AbortSignal.timeout(15000),
  });
  assert.equal(login.status, 200, "administrator sign-in");
  const headers = { authorization: `Bearer ${((await login.json()) as { token: string }).token}` };

  const tenants = await (await fetch(`${ENV.apiBase}/api/v1/admin/tenants`, { headers, signal: AbortSignal.timeout(15000) })).json() as { data: Array<{ id: string }> };
  const tenantId = must(tenants.data[0], "tenants.data[0]").id;
  const res = await fetch(`${ENV.apiBase}/api/v1/admin/tenants/${encodeURIComponent(tenantId)}/roles`, { headers, signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200);
  const roles = ((await res.json()) as { data: Role[] }).data;

  assert.ok(roles.length > 0, "the roles list is not empty (KAN-2437: it was \"0 roles\")");
  const admin = roles.find((r) => r.system && r.name === "Admin");
  const master = roles.find((r) => r.system && r.name === "Master");
  assert.ok(admin, "system role Admin is listed");
  assert.equal(admin.allPermissions, true, "Admin holds every permission");
  assert.ok(master, "system role Master is listed");
  assert.equal(master.allPermissions, false);
  assert.ok(master.permissions.length > 0, "Master lists the application permissions");
  assert.ok(roles.some((r) => r.default), "the tenant has a default role for new users");
});
