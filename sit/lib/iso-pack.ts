// Shared by the live ISO pack cases (230, 231; KAN-2582, KAN-2583): sign in as the seeded ISO user, call the API, and check
// that a seeded definition has a filled dataset and that its sample messages pass the product's own validation API.
// The cases skip, never fail, when the ISO user is not seeded or the packs have not been run on this stack.
import assert from "node:assert/strict";
import { ENV } from "./env.ts";
import { isoCredentials } from "./iso-user.mjs";
import { buildSampleRows } from "../../scripts/iso/lib/sample-rows.mjs";

/** A JSON-shaped answer from the API. */
type Json = ReturnType<typeof JSON.parse>;

/** One API call; the body is parsed when it is JSON. */
export async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(Math.max(ENV.requestTimeoutMs, 60000)),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

/** The ISO user's token, or null when the stack has not been seeded (or the credentials are not set for it). */
export async function isoToken(): Promise<string | null> {
  const login = await call("POST", "/api/v1/session/login", undefined, isoCredentials());
  if (login.status === 401) return null;
  assert.equal(login.status, 200, "the ISO user signs in");
  return login.json.token as string;
}

/** The saved definitions whose name matches, newest first as the API lists them. */
export async function savedDefinitions(token: string, match: RegExp): Promise<Json[]> {
  const list = await call("GET", "/api/v1/definitions?source=saved", token);
  assert.equal(list.status, 200, "list definitions");
  return ((list.json.data ?? []) as Json[]).filter((row) => match.test(String(row.name)));
}

/**
 * Checks one seeded definition end to end: published, every tag kept, a dataset with messages whose stored count matches,
 * and sample messages made from its scheme that pass POST /api/v1/validate.
 */
export async function assertSeededDefinition(token: string, row: Json, format: "xml" | "json") {
  const def = await call("GET", `/api/v1/definitions/${encodeURIComponent(row.id)}`, token);
  assert.equal(def.status, 200, `open ${row.name}`);
  assert.equal(def.json.state, "active", `${row.name} is published`);
  assert.ok(Array.isArray(def.json.fields) && def.json.fields.length > 0, `${row.name} keeps its tags`);
  const sets = await call("GET", `/api/v1/definitions/${encodeURIComponent(row.id)}/datasets`, token);
  assert.equal(sets.status, 200);
  const filled = ((sets.json.data ?? []) as Json[]).find((set) => Number(set.row_count) > 0);
  assert.ok(filled, `${row.name} has a dataset with messages`);
  const page = await call("GET", `/api/v1/datasets/${encodeURIComponent(filled.id)}/messages?limit=1&offset=0`, token);
  assert.equal(page.status, 200);
  assert.equal(Number(page.json.total), Number(filled.row_count), `${row.name}: stored messages match the dataset's row count`);
  assert.ok(String(page.json.data?.[0]?.payload?.content ?? "").length > 0, `${row.name}: a stored message has content`);
  const scheme = await call("GET", `/api/v1/catalog/designer-types/${encodeURIComponent(def.json.schemaId)}`, token);
  assert.equal(scheme.status, 200, `${row.name}: its scheme is still there`);
  for (const message of buildSampleRows(scheme.json.data, { count: 2, format })) {
    const checked = await call("POST", "/api/v1/validate", token, { fields: message.fields, payload: message.payload });
    assert.equal(checked.status, 200);
    assert.equal(checked.json.valid, true, `${row.name}: ${JSON.stringify(checked.json.findings ?? []).slice(0, 300)}`);
  }
}
