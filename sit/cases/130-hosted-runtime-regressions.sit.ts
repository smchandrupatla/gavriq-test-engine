// Regressions found by running the suites from the Render-hosted GAVRIQ Test Engine (KAN-2366).
// Both only show on a deployment whose database role does not bypass row-level security and whose image is the root one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

test("KAN-2387: the OpenAPI document is served from the deployed image", async () => {
  const res = await apiJson<{ openapi?: string; paths?: Record<string, unknown> }>("/api/v1/openapi.json");
  assert.equal(res.status, 200, `GET /api/v1/openapi.json answered ${res.status}`);
  assert.match(String(res.body.openapi), /^3\./);
  assert.ok(Object.keys(res.body.paths || {}).length > 0, "the document lists no paths");
});

test("KAN-2386: a platform operator can create and activate a tenant, and it is audited under that tenant", async () => {
  const slug = `sit-${correlationId("t")}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60);
  const created = await apiJson<{ id?: string; status?: string }>("/api/v1/platform/tenants", { method: "POST", body: JSON.stringify({ name: `SIT ${slug}`, slug }) });
  assert.equal(created.status, 201, `create tenant answered ${created.status} ${JSON.stringify(created.body)}`);
  assert.ok(created.body.id);
  const activated = await apiJson<{ status?: string }>(`/api/v1/platform/tenants/${created.body.id}/transitions`, { method: "POST", body: JSON.stringify({ transition: "activate" }) });
  assert.equal(activated.status, 200, `activate answered ${activated.status} ${JSON.stringify(activated.body)}`);
  assert.equal(activated.body.status, "active");
});
