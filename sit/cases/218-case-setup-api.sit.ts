import { test, after } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

// KAN-2618 (Task 1 of the test case setup framework): a test case and a test suite carry a `setup`
// block (target external system, datasets, responder stubs, optional feeder), through the real API.
// A case is created with a setup and read back; a PUT that omits setup leaves it, null clears it, an
// object replaces it; an unknown field, an unknown role and an id that is not in the caller's tenant
// are 422 naming the field and change nothing; the change shows in History; a suite carries a shared
// setup the same way. Not covered here (no live responder or feeder is created by this case): running
// a case with its setup (Task 2) and the designer screen (Task 4). The shape and ownership checks are
// unit-tested in tests/case-setup.test.ts and tests/case-setup-store.test.ts.

type Setup = Record<string, unknown>;
type CaseBody = { id: string; etag: string };

const cleanups: Array<() => Promise<void>> = [];
after(async () => { for (const clean of cleanups.reverse()) await clean().catch(() => undefined); });

async function newDataset(label: string): Promise<string> {
  const created = await apiJson<{ id: string; etag: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: correlationId(label) }) });
  assert.ok(created.status < 300, JSON.stringify(created.body));
  cleanups.push(async () => { await apiJson(`/api/v1/datasets/${created.body.id}`, { method: "DELETE", headers: { "if-match": created.body.etag } }); });
  return created.body.id;
}

async function newCase(label: string, setup?: Setup): Promise<CaseBody> {
  const created = await apiJson<CaseBody>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: correlationId(label), objective: "setup round trip", ...(setup ? { setup } : {}) }) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  cleanups.push(async () => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-cases/${id}`);
    await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  });
  return created.body;
}

const readCase = async (id: string) => (await apiJson<{ data: { setup: Setup | null; etag: string } }>(`/api/v1/test-cases/${id}`)).body.data;
const putCase = (id: string, etag: string, body: Setup) => apiJson<{ data?: { setup: Setup | null; etag: string }; fields?: Record<string, string>; message?: string }>(`/api/v1/test-cases/${id}`, { method: "PUT", headers: { "if-match": etag }, body: JSON.stringify(body) });

test("a case created with a setup returns it, and a case without one has none", async () => {
  const datasetId = await newDataset("SIT-KAN2618-ds");
  const setup = { target: { externalSystemId: "ext_core" }, datasets: [{ datasetId, role: "input" }], responders: [], feeder: null };
  const withSetup = await newCase("SIT-KAN2618-with", setup);
  assert.deepEqual((await readCase(withSetup.id)).setup, setup);
  const plain = await newCase("SIT-KAN2618-plain");
  assert.equal((await readCase(plain.id)).setup, null, "a case with no setup behaves as before: no setup stored");
});

test("PUT: omitted leaves the setup, an object replaces it, null clears it", async () => {
  const created = await newCase("SIT-KAN2618-put", { target: { externalSystemId: "ext_core" } });
  const renamed = await putCase(created.id, created.etag, { objective: "renamed objective" });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.deepEqual(renamed.body.data?.setup, { target: { externalSystemId: "ext_core" } }, "a patch without setup leaves it");
  const replaced = await putCase(created.id, String(renamed.body.data?.etag), { setup: { target: { externalSystemId: "ext_fraud" } } });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  assert.deepEqual((await readCase(created.id)).setup, { target: { externalSystemId: "ext_fraud" } });
  const cleared = await putCase(created.id, String(replaced.body.data?.etag), { setup: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal((await readCase(created.id)).setup, null);
});

test("a bad setup is 422 naming the field and nothing is saved", async () => {
  const created = await newCase("SIT-KAN2618-bad", { target: { externalSystemId: "ext_core" } });
  const attempts: Array<[Setup, string]> = [
    [{ surprise: 1 }, "setup.surprise"],
    [{ datasets: [{ datasetId: "ds_x", role: "expected" }] }, "setup.datasets[0].role"],
    [{ responders: [{ stubId: "stub_x", ensure: "stopped" }] }, "setup.responders[0].ensure"],
    [{ feeder: "fdr_x" }, "setup.feeder"],
    [{ target: { externalSystemId: "ext_that_is_not_in_this_tenant" } }, "setup.target.externalSystemId"],
    [{ datasets: [{ datasetId: "ds_that_is_not_in_this_tenant" }] }, "setup.datasets[0].datasetId"],
    [{ responders: [{ stubId: "stub_that_is_not_in_this_tenant" }] }, "setup.responders[0].stubId"],
    [{ feeder: { feederId: "fdr_that_is_not_in_this_tenant" } }, "setup.feeder.feederId"],
  ];
  for (const [setup, field] of attempts) {
    const fresh = await readCase(created.id);
    const res = await putCase(created.id, fresh.etag, { setup });
    assert.equal(res.status, 422, `${field}: ${JSON.stringify(res.body)}`);
    assert.ok(JSON.stringify(res.body).includes(field), `names ${field}: ${JSON.stringify(res.body)}`);
  }
  assert.deepEqual((await readCase(created.id)).setup, { target: { externalSystemId: "ext_core" } }, "every refused save left the setup as it was");
  const refusedCreate = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: correlationId("SIT-KAN2618-refused"), setup: { datasets: [{ datasetId: "ds_that_is_not_in_this_tenant" }] } }) });
  assert.equal(refusedCreate.status, 422, JSON.stringify(refusedCreate.body));
});

test("a setup change appears in the case History", async () => {
  const created = await newCase("SIT-KAN2618-history");
  const changed = await putCase(created.id, created.etag, { setup: { target: { externalSystemId: "ext_core" } } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const history = await apiJson<{ data: Array<{ action: string; changes?: Array<{ field: string }> }> }>(`/api/v1/test-cases/${created.id}/history`);
  assert.equal(history.status, 200);
  assert.ok(JSON.stringify(history.body.data).includes("setup"), "the History entry for the update names the setup field");
});

test("a suite carries a shared setup the same way", async () => {
  const created = await apiJson<{ id: string; etag: string }>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: correlationId("SIT-KAN2618-suite"), setup: { target: { externalSystemId: "ext_core" } } }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  cleanups.push(async () => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-suites/${id}`);
    await apiJson(`/api/v1/test-suites/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  });
  const read = async () => (await apiJson<{ data: { setup: Setup | null; etag: string } }>(`/api/v1/test-suites/${id}`)).body.data;
  assert.deepEqual((await read()).setup, { target: { externalSystemId: "ext_core" } });
  const put = (etag: string, body: Setup) => apiJson(`/api/v1/test-suites/${id}`, { method: "PUT", headers: { "if-match": etag }, body: JSON.stringify(body) });
  assert.equal((await put((await read()).etag, { name: correlationId("SIT-KAN2618-suite-renamed") })).status, 200);
  assert.deepEqual((await read()).setup, { target: { externalSystemId: "ext_core" } }, "rename leaves the shared setup");
  const refused = await put((await read()).etag, { setup: { responders: [{ stubId: "stub_that_is_not_in_this_tenant" }] } });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.ok(JSON.stringify(refused.body).includes("setup.responders[0].stubId"));
  assert.equal((await put((await read()).etag, { setup: null })).status, 200);
  assert.equal((await read()).setup, null);
});
