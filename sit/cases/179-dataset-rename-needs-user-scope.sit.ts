import { after, test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";
import { must } from "../lib/must.ts";

// KAN-2499 (UC-dataset, UC-reports): renaming a dataset runs under the caller's own data scope.
// Two ordinary members are created through the admin API; the owner makes a private dataset, and the
// colleague, who holds artefacts:write but was given no access, tries to rename it. The colleague gets
// 404 (never 412, so a wrong etag is no way to probe for the dataset), and the name is unchanged.
// Before the fix the PATCH ran as a bare tenant and row-level security let the rename through.

type Json = Record<string, unknown>;
type Row = { id: string; slug?: string; etag?: unknown };
const nonce = Date.now().toString(36);
const PASSWORD = `Kan2499-${nonce}-Password-1`;
const created: string[] = [];
let tenantId = "";
let dataset: { id: string; etag: string } | null = null;
let ownerToken = "";

async function raw(method: string, path: string, token: string | undefined, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
}

async function adminToken() {
  const login = await raw("POST", "/api/v1/session/login", undefined, { username: ENV.username, password: ENV.password });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return login.body.token as string;
}

async function member(admin: string, suffix: string) {
  const username = `k2499${nonce}.${suffix}`;
  const made = await raw("POST", `/api/v1/admin/tenants/${tenantId}/users`, admin, {
    username, displayName: `K2499 ${nonce} ${suffix}`, email: `${username}@example.invalid`, password: PASSWORD,
    securityQuestion: "What is the marker?", securityAnswer: nonce,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  created.push(made.body.id as string);
  const login = await raw("POST", "/api/v1/session/login", undefined, { username, password: PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  // KAN-2442: finish the forced change of the admin-issued password first.
  return (await acceptTemporaryPassword({ token: login.body.token as string, temporaryPassword: PASSWORD })).token;
}

after(async () => {
  if (dataset && ownerToken) {
    const current = await raw("GET", `/api/v1/datasets/${dataset.id}`, ownerToken);
    const gone = await raw("DELETE", `/api/v1/datasets/${dataset.id}`, ownerToken, undefined, { "if-match": String(current.body.etag ?? dataset.etag) });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: dataset ${dataset.id} was left behind (${gone.status})`);
  }
  if (!created.length) return;
  const admin = await adminToken();
  const listed = ((await raw("GET", `/api/v1/admin/tenants/${tenantId}/users`, admin)).body.data as Row[] | undefined) || [];
  for (const id of created) {
    const gone = await raw("DELETE", `/api/v1/admin/tenants/${tenantId}/users/${id}`, admin, undefined, { "if-match": String(listed.find((u) => u.id === id)?.etag ?? "") });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: user ${id} was left behind (${gone.status})`);
  }
});

test("KAN-2499 a member cannot rename another member's private dataset, with the right etag or a wrong one", async () => {
  const admin = await adminToken();
  const tenants = await raw("GET", "/api/v1/admin/tenants", admin);
  const tenantRows = tenants.body.data as Row[];
  tenantId = must(tenantRows.find((t) => t.slug === ENV.tenantSlug) ?? tenantRows[0], "a tenant").id;
  ownerToken = await member(admin, "owner");
  const colleagueToken = await member(admin, "colleague");

  const name = `K2499 private ${nonce}`;
  const made = await raw("POST", "/api/v1/datasets", ownerToken, { name });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  dataset = { id: made.body.id as string, etag: made.body.etag as string };
  const read = await raw("GET", `/api/v1/datasets/${dataset.id}`, ownerToken);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const etag = String(read.body.etag);

  for (const [label, ifMatch] of [["the correct etag", etag], ["a wrong etag", '"999999"']] as const) {
    const res = await raw("PATCH", `/api/v1/datasets/${dataset.id}`, colleagueToken, { name: `hijacked ${label}` }, { "if-match": ifMatch });
    assert.equal(res.status, 404, `${label}: the colleague cannot see the dataset, so it is a plain 404 (got ${res.status} ${JSON.stringify(res.body)})`);
  }

  const unchanged = await raw("GET", `/api/v1/datasets/${dataset.id}`, ownerToken);
  assert.equal(unchanged.body.name, name, "the owner's dataset keeps its name");

  const own = await raw("PATCH", `/api/v1/datasets/${dataset.id}`, ownerToken, { name: `${name} renamed` }, { "if-match": etag });
  assert.equal(own.status, 200, `the owner can still rename it: ${JSON.stringify(own.body)}`);
});
