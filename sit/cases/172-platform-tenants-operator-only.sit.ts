/**
 * Sand Bench — platform tenant routes are operator-only (KAN-2351)
 *
 * /api/v1/platform/tenants* acts on EVERY tenant, so it needs platform:admin in the master tenant.
 * It used to check admin:tenant, which every tenant administrator holds: an administrator of
 * tenant A could list all tenants and suspend tenant B. This case proves, against the live stack:
 *   - the platform operator (the built-in admin, master tenant) lists tenants and can create one;
 *   - a real administrator of a separate throwaway tenant gets 403 on list, create, transition
 *     and rename of another tenant, and tenant B's status is unchanged afterwards.
 * There is no tenant-delete route, so the two throwaway "kan2351-*" tenants stay behind, as the
 * pentest provisioning helper documents for its own tenants.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { adminToken } from "../lib/pentest/provision.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

const tag = `kan2351${Date.now().toString(36)}`;
const PASSWORD = `Pentest-${tag}-Pass!9`;

async function makeTenant(token: string, suffix: string): Promise<string> {
  const made = await raw({ method: "POST", path: "/api/v1/platform/tenants", token, body: JSON.stringify({ name: `KAN2351 ${tag}${suffix}`, slug: `kan2351-${tag}${suffix}` }) });
  assert.equal(made.status, 201, `operator creates tenant ${suffix}: ${made.text}`);
  const id = (made.json as { id: string }).id;
  const active = await raw({ method: "POST", path: `/api/v1/platform/tenants/${id}/transitions`, token, body: JSON.stringify({ transition: "activate" }) });
  assert.equal(active.status, 200, `operator activates tenant ${suffix}: ${active.text}`);
  return id;
}

/** A real, signed-in administrator (system Admin role) of the given tenant. */
async function tenantAdminOf(operator: string, tenantId: string): Promise<string> {
  const username = `${tag}.admin`;
  const created = await raw({ method: "POST", path: `/api/v1/admin/tenants/${tenantId}/users`, token: operator, body: JSON.stringify({
    username, displayName: "KAN2351 tenant admin", email: `${username}@example.invalid`, password: PASSWORD,
    securityQuestion: "Marker?", securityAnswer: tag,
  }) });
  assert.equal(created.status, 201, `create tenant admin user: ${created.text}`);
  const user = created.json as { id: string; etag: string };
  const roles = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantId}/roles`, token: operator });
  assert.equal(roles.status, 200, `list roles: ${roles.text}`);
  const adminRole = ((roles.json as { data: Array<{ id: string; name: string; system?: boolean }> }).data).find((r) => r.system && r.name === "Admin");
  assert.ok(adminRole, "the new tenant has a system Admin role");
  const granted = await raw({ method: "PATCH", path: `/api/v1/admin/tenants/${tenantId}/users/${user.id}`, token: operator, headers: { "if-match": user.etag }, body: JSON.stringify({ roleIds: [adminRole.id] }) });
  assert.equal(granted.status, 200, `grant Admin role: ${granted.text}`);
  const signedIn = await raw({ method: "POST", path: "/api/v1/session/login", body: JSON.stringify({ username, password: PASSWORD }) });
  assert.equal(signedIn.status, 200, `tenant admin signs in: ${signedIn.text}`);
  // KAN-2442: finish the forced change of the admin-issued password, or the "refused" checks would be 403 password_change_required.
  return (await acceptTemporaryPassword({ token: (signedIn.json as { token: string }).token, temporaryPassword: PASSWORD })).token;
}

test("a tenant administrator cannot list, create, suspend or rename tenants; the platform operator can", async () => {
  const operator = await adminToken();
  const listed = await raw({ method: "GET", path: "/api/v1/platform/tenants", token: operator });
  assert.equal(listed.status, 200, "the platform operator lists tenants");

  const tenantA = await makeTenant(operator, "a");
  const tenantB = await makeTenant(operator, "b");
  const adminA = await tenantAdminOf(operator, tenantA);

  // Prove the caller really is an administrator (so the 403s below are about platform scope).
  const own = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantA}/users`, token: adminA });
  assert.equal(own.status, 200, "tenant A's administrator administers tenant A");

  const list = await raw({ method: "GET", path: "/api/v1/platform/tenants", token: adminA });
  assert.equal(list.status, 403, `list refused: ${list.text}`);
  assert.match(list.text, /platform:admin/);
  const create = await raw({ method: "POST", path: "/api/v1/platform/tenants", token: adminA, body: JSON.stringify({ name: "Rogue", slug: `rogue-${tag}` }) });
  assert.equal(create.status, 403, "create refused");
  const suspend = await raw({ method: "POST", path: `/api/v1/platform/tenants/${tenantB}/transitions`, token: adminA, body: JSON.stringify({ transition: "suspend" }) });
  assert.equal(suspend.status, 403, "suspending another tenant refused");
  const rename = await raw({ method: "PATCH", path: `/api/v1/platform/tenants/${tenantB}`, token: adminA, body: JSON.stringify({ name: "Pwned" }) });
  assert.equal(rename.status, 403, "renaming another tenant refused");

  const after = await raw({ method: "GET", path: "/api/v1/platform/tenants", token: operator });
  const b = ((after.json as { data: Array<{ id: string; status: string; name: string }> }).data).find((t) => t.id === tenantB);
  assert.equal(b?.status, "active", "tenant B was not suspended");
  assert.notEqual(b?.name, "Pwned", "tenant B was not renamed");
});
