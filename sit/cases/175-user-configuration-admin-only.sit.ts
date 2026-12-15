import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

// KAN-2396 (UC-configurationUserConfiguration, UC-configurationUsers, UC-configurationUserRoles,
// UC-configurationActiveConnections): User Management is split into separate screens, and User
// configuration (the user limit and the sign-up rules, moved out of the Users screen) is for
// administrators only. Against the deployed stack: the split pages are served, the Users screen no
// longer carries the limit and Sign-ups cards, the old #roles address redirects, a narrow API key
// is refused (403) on the limit and sign-up settings, and the administrator's own round trip works
// and is put back.

const suffix = Math.random().toString(16).slice(2, 8);

async function web(path: string) {
  const res = await screenFetch(`${ENV.webBase}${path}`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  return { status: res.status, text: await res.text() };
}

async function withKey(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", "x-api-key": key },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return res.status;
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit kan-2396 ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

async function tenantId() {
  const res = await apiJson<{ data: Array<{ id: string; slug: string }> }>("/api/v1/admin/tenants");
  assert.equal(res.status, 200);
  const own = res.body.data.find((t) => t.slug === ENV.tenantSlug) ?? res.body.data[0];
  assert.ok(own, "the operator's own tenant is listed");
  return own.id;
}

test("KAN-2396 the split screens are served and the menu lists them", async () => {
  for (const page of ["user-management.html", "user-roles.html", "active-connections.html", "user-configuration.html"]) {
    assert.equal((await web(`/${page}`)).status, 200, page);
  }
  const nav = (await web("/js/sbe-nav.js")).text;
  // KAN-2466: Users, User roles and Functional access are tabs of User configuration, not menu items.
  for (const label of ["Active connections", "User configuration"]) assert.ok(nav.includes(`"label": "${label}"`), label);
  for (const label of ["User roles", "Functional access"]) assert.ok(!nav.includes(`"label": "${label}"`), `${label} is a tab, not a menu item`);
  assert.ok(!nav.includes("Configuration User Roles"), "the strikethrough item is gone");
});

test("KAN-2396 the Users screen no longer carries the limit and Sign-ups cards; User configuration does and is guarded for administrators", async () => {
  const users = (await web("/user-management.html")).text;
  assert.ok(!users.includes("ta-limit-card") && !users.includes("ta-signup-card"));
  const cfg = (await web("/user-configuration.html")).text;
  for (const id of ["ta-limit-card", "ta-signup-card", "ta-limit-save", "ta-signup-save", "ta-limit-hint"]) assert.ok(cfg.includes(`id="${id}"`), id);
  // KAN-2466: the page also holds the Users and Roles tabs, so its guard is viewUsers; the cards and their API need manageUsers.
  assert.match(cfg, /data-require-admin="viewUsers"/);
});

test("KAN-2396 the old #roles address and the retired stub lead to User roles", async () => {
  assert.match((await web("/user-management.html")).text, /\/user-roles\.html/);
  assert.match((await web("/configuration-user-roles.html")).text, /\/user-roles\.html/);
});

test("KAN-2396 a narrow key is refused (403) on the limit and sign-up settings; users:read alone cannot read them either", async () => {
  const id = await tenantId();
  const base = `/api/v1/admin/tenants/${id}`;
  for (const scopes of [["results:read"], ["users:read"]]) {
    const key = await makeKey(scopes);
    try {
      assert.equal(await withKey(key.secret, "GET", `${base}/user-limit`), 403, `${scopes} GET user-limit`);
      assert.equal(await withKey(key.secret, "GET", `${base}/signup-settings`), 403, `${scopes} GET signup-settings`);
      assert.equal(await withKey(key.secret, "PATCH", `${base}/user-limit`, { maxUsers: 5000 }), 403, `${scopes} PATCH user-limit`);
      assert.equal(await withKey(key.secret, "PATCH", `${base}/signup-settings`, { signupFrozen: true }), 403, `${scopes} PATCH signup-settings`);
    } finally {
      assert.equal((await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 200, "the helper key is revoked");
    }
  }
  const after = await apiJson<{ signupFrozen: boolean }>(`${base}/signup-settings`);
  assert.equal(after.status, 200);
  assert.equal(after.body.signupFrozen, false, "the refused PATCH changed nothing");
});

test("KAN-2396 the administrator reads and changes the limit; lowering it below the current user count is refused; the limit is restored", async () => {
  const id = await tenantId();
  const path = `/api/v1/admin/tenants/${id}/user-limit`;
  const current = await apiJson<{ maxUsers: number; used: number }>(path);
  assert.equal(current.status, 200);
  const { maxUsers, used } = current.body;
  try {
    if (used > 1) {
      const below = await apiJson<{ error?: { fields?: Record<string, string> } }>(path, { method: "PATCH", body: JSON.stringify({ maxUsers: used - 1 }) });
      assert.equal(below.status, 422);
      assert.equal(below.body.error?.fields?.maxUsers, "below_current_usage");
    }
    const target = maxUsers === 250 ? 251 : 250;
    const changed = await apiJson<{ maxUsers: number }>(path, { method: "PATCH", body: JSON.stringify({ maxUsers: target }) });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.maxUsers, target);
  } finally {
    const restored = await apiJson(path, { method: "PATCH", body: JSON.stringify({ maxUsers }) });
    assert.equal(restored.status, 200, "the original limit is put back");
  }
});
