import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken, withThrowawayUsers } from "../lib/pentest/provision.ts";
import { raw } from "../lib/pentest/http.ts";

// KAN-2439 (follows KAN-2406, parent KAN-2397): Application Configuration is administrators-only in the
// API, not only in the screens. Operator decision, 2026-12-04: "Close non-admin access to Application
// Configuration." Against the deployed stack, for every API behind the six screens (Defaults & limits,
// Lists & naming, Events, Notifications, Security & access, Connections):
//   - a signed-in non-administrator (a throwaway user holding what every ordinary account holds) gets 403,
//   - a caller with no session gets 401,
//   - the administrator reads each GET (200); writes are not run as the administrator, so the case
//     leaves no configuration changed.
// The narrow read-only paths that stay open to a signed-in non-administrator are pinned last, each with
// the reason it exists: the Import schema screen's Source format picker and file-size cap, and the
// delivery-target pickers on run, schedule, suite, Data feeder and Data responder screens.
// Test Engine catalogue note: every case name is a literal.

type Call = [method: string, path: string, body?: unknown];

const READS: Call[] = [
  // Events
  ["GET", "/api/v1/events/catalog"],
  ["GET", "/api/v1/events?limit=5"],
  ["GET", "/api/v1/events/framework"],
  ["GET", "/api/v1/events/headers"],
  ["GET", "/api/v1/events/export?format=json"],
  ["GET", "/api/v1/settings/eventing"],
  // Lists & naming
  ["GET", "/api/v1/list-boxes"],
  ["GET", "/api/v1/list-boxes/items/zz-kan2439/history"],
  ["GET", "/api/v1/list-boxes/items/zz-kan2439/versions"],
  ["GET", "/api/v1/naming"],
  ["GET", "/api/v1/naming-conventions"],
  ["GET", "/api/v1/naming/rule/history"],
  ["GET", "/api/v1/naming/rule/versions"],
  // Defaults & limits
  ["GET", "/api/v1/settings"],
  ["GET", "/api/v1/tenant/quotas"],
  // Security & access
  ["GET", "/api/v1/settings/authenticator"],
  ["GET", "/api/v1/security/status"],
  ["GET", "/api/v1/security/policies"],
  ["GET", "/api/v1/security/records?pageSize=5"],
  // Connections
  ["GET", "/api/v1/external-systems/grouped"],
  ["GET", "/api/v1/external-systems/ext_core/sample"],
  ["GET", "/api/v1/external-systems/ext_core/history"],
  ["GET", "/api/v1/external-systems/ext_core/versions"],
  ["GET", "/api/v1/external-systems/kafka/connectivity-check/zz-kan2439"],
];

const WRITES: Call[] = [
  ["PATCH", "/api/v1/events/framework", { enabled: false }],
  ["PATCH", "/api/v1/events/headers", { value: {} }],
  ["PUT", "/api/v1/settings/eventing", { enabled: false }],
  ["PATCH", "/api/v1/settings/eventing", { enabled: false }],
  ["POST", "/api/v1/settings/eventing/test", { value: { enabled: false } }],
  ["POST", "/api/v1/settings/eventing/dummy", { value: { enabled: false } }],
  ["POST", "/api/v1/list-boxes/sourceFormat/items", { value: "zz-kan2439", label: "ZZ" }],
  ["PATCH", "/api/v1/list-boxes/sourceFormat/items/zz-kan2439", { label: "ZZ" }],
  ["DELETE", "/api/v1/list-boxes/sourceFormat/items/zz-kan2439"],
  ["POST", "/api/v1/list-boxes/items/zz-kan2439/notes", { text: "KAN-2439" }],
  ["POST", "/api/v1/naming", { kind: "rule", pattern: "RUL-{seq}" }],
  ["POST", "/api/v1/naming/preview", { kind: "rule" }],
  ["DELETE", "/api/v1/naming/rule"],
  ["POST", "/api/v1/naming/rule/notes", { text: "KAN-2439" }],
  ["POST", "/api/v1/settings", { key: "zz-kan2439", value: 1 }],
  ["PATCH", "/api/v1/settings/zz-kan2439", { value: 1 }],
  ["PUT", "/api/v1/settings/import-schema", { maxFileSizeBytes: 2048 }],
  ["PATCH", "/api/v1/settings/authenticator", { enabled: false }],
  ["PUT", "/api/v1/security/policies", { data: [] }],
  ["PATCH", "/api/v1/security/encryption", { writeEnabled: false }],
  ["POST", "/api/v1/security/rotate", {}],
  ["POST", "/api/v1/security/remediate", {}],
  ["PUT", "/api/v1/external-systems/zz-kan2439", { name: "KAN-2439", channel: "api" }],
  ["DELETE", "/api/v1/external-systems/zz-kan2439"],
  ["POST", "/api/v1/external-systems/zz-kan2439/probe", {}],
  ["POST", "/api/v1/external-systems/zz-kan2439/send", {}],
  ["POST", "/api/v1/external-systems/zz-kan2439/notes", { text: "KAN-2439" }],
  ["POST", "/api/v1/external-systems/kafka/connectivity-check", {}],
  ["PATCH", "/api/v1/settings/integration", { value: {} }],
];

const label = ([method, path]: Call) => `${method} ${path}`;
const send = (token: string | undefined, [method, path, body]: Call) =>
  raw({ method, path, token, body: body === undefined ? undefined : JSON.stringify(body) });

test("KAN-2439 a non-administrator gets 403 on every Application Configuration read and write", async () => {
  await withThrowawayUsers(1, `kan2439n${Date.now().toString(36)}`, async ([user]) => {
    const open: string[] = [];
    for (const call of [...READS, ...WRITES]) {
      const res = await send(must(user, "user").token, call);
      if (res.status !== 403) open.push(`${label(call)} -> ${res.status}`);
    }
    assert.deepEqual(open, [], "these endpoints still answer an ordinary signed-in account");
  });
});

test("KAN-2439 a caller with no session gets 401 on every Application Configuration read and write", async () => {
  const open: string[] = [];
  for (const call of [...READS, ...WRITES]) {
    const res = await send(undefined, call);
    if (res.status !== 401) open.push(`${label(call)} -> ${res.status}`);
  }
  assert.deepEqual(open, [], "these endpoints answer without a session");
});

test("KAN-2439 the administrator still reads every Application Configuration endpoint", async () => {
  const token = await adminToken();
  const refused: string[] = [];
  for (const call of READS) {
    const res = await send(token, call);
    // 404 is fine for the probe ids (no such item or system); the point is that the permission check passes.
    if (res.status === 401 || res.status === 403 || res.status >= 500) refused.push(`${label(call)} -> ${res.status}`);
  }
  assert.deepEqual(refused, [], "the administrator must not be refused or hit a server error");
  for (const path of ["/api/v1/events/catalog", "/api/v1/events/framework", "/api/v1/list-boxes", "/api/v1/naming", "/api/v1/security/status", "/api/v1/external-systems/grouped", "/api/v1/tenant/quotas", "/api/v1/settings/eventing", "/api/v1/settings/authenticator"]) {
    assert.equal((await asToken(token, "GET", path)).status, 200, `${path} answers the administrator`);
  }
});

test("KAN-2439 narrow exceptions: the Import schema screen's pickers stay readable by a non-administrator, the writes do not", async () => {
  await withThrowawayUsers(1, `kan2439e${Date.now().toString(36)}`, async ([user]) => {
    const list = await asToken(must(user, "user").token, "GET", "/api/v1/list-boxes/sourceFormat");
    assert.equal(list.status, 200, "Source format picker: one list, read by any session");
    const cap = await asToken(must(user, "user").token, "GET", "/api/v1/settings/import-schema");
    assert.equal(cap.status, 200, "the file-size cap shown on the upload screen");
    assert.deepEqual(Object.keys((cap.json as { data: object }).data), ["maxFileSizeBytes"], "one number and nothing else");
    for (const call of [["GET", "/api/v1/list-boxes/sourceFormat"], ["GET", "/api/v1/settings/import-schema"]] as Call[]) {
      assert.equal((await send(undefined, call)).status, 401, `${label(call)} needs a session`);
    }
  });
});

test("KAN-2439 narrow exception: a non-administrator sees delivery targets only as a picker projection, never the connection", async () => {
  await withThrowawayUsers(1, `kan2439p${Date.now().toString(36)}`, async ([user]) => {
    const picker = await asToken(must(user, "user").token, "GET", "/api/v1/external-systems");
    assert.equal(picker.status, 200, "run, schedule, suite, Data feeder and Data responder screens still list targets");
    const rows = (picker.json as { data: Array<Record<string, unknown>> }).data;
    assert.ok(rows.length > 0, "the seeded external systems are offered");
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ["channel", "enabled", "family", "id", "kind", "name"], `picker row ${String(row.id)} carries no endpoint, queue, topic, headers or technical details`);
    }
    const channel = await asToken(must(user, "user").token, "GET", "/api/v1/external-systems?channel=api");
    assert.equal(channel.status, 200, "the channel filter used by the run screen still works");
    const full = (await asToken(await adminToken(), "GET", "/api/v1/external-systems")).json as { data: Array<Record<string, unknown>> };
    assert.ok(full.data.every((row) => "endpoint" in row && "headers" in row), "the administrator still gets the full connection rows");
    assert.equal((await send(undefined, ["GET", "/api/v1/external-systems"])).status, 401);
  });
});
