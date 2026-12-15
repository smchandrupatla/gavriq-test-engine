import { apiJson, correlationId } from "./client.ts";
import { ENV } from "./env.ts";

// Fixtures the case-setup SIT cases share (225 case-setup-run, 226 case-steps-run): a dataset, a test case with a
// setup, a published api responder stub that is NOT answering yet, and the run calls. Everything a case creates is
// removed again by `runCleanups`, which the case registers with node:test's `after`.

type Etagged = { id: string; etag: string };
export type Run = { runId: string; status: string; result: string; reason?: string; totals: { generated: number } };
export type SetupUsed = {
  target: { source: string; externalSystemId?: string; overriddenExternalSystemId?: string };
  responders: Array<{ stubId: string; name?: string; was: string; activated: boolean; stopAfter: boolean; inboundIds?: string[] }>;
  feeder: { feederId: string; runId?: string } | null;
};
type StubRevision = { id: string; etag: string; apiToken?: string | null };

const cleanups: Array<() => Promise<void>> = [];
export async function runCleanups(): Promise<void> {
  for (const clean of cleanups.reverse()) await clean().catch(() => undefined);
}

export async function newDataset(label: string): Promise<string> {
  const created = await apiJson<Etagged>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: correlationId(`${label}-ds`), messageTypeCode: ENV.messageTypeCode }) });
  if (created.status >= 300) throw new Error(`dataset not created: ${JSON.stringify(created.body)}`);
  cleanups.push(async () => { await apiJson(`/api/v1/datasets/${created.body.id}`, { method: "DELETE", headers: { "if-match": created.body.etag } }); });
  return created.body.id;
}

/** A case with the given dataset and any extra writable fields (setup, steps, assertions). Returns its id. */
export async function newCase(label: string, datasetId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const created = await apiJson<Etagged>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: correlationId(`${label}-case`), objective: "setup run", datasetId, ...extra }) });
  if (created.status !== 200) throw new Error(`case not created: ${created.status} ${JSON.stringify(created.body)}`);
  const id = created.body.id;
  cleanups.push(async () => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-cases/${id}`);
    await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  });
  return id;
}

/** A published api-technology stub that is NOT answering yet (publishing does not activate it). */
export async function publishedStub(label: string): Promise<{ id: string; name: string }> {
  const name = correlationId(label);
  const stub = (await apiJson<Etagged>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "api" }) })).body;
  cleanups.push(async () => {
    const row = await apiJson<{ status: string; etag: string }>(`/api/v1/data-responders/${stub.id}`);
    if (row.status === 200 && row.body.status !== "archived") await apiJson(`/api/v1/data-responders/${stub.id}/archive`, { method: "POST", headers: { "if-match": row.body.etag }, body: "{}" });
  });
  const field = (await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`)).body.data[0];
  if (!field) throw new Error("the SIT fixture message type should have at least one field");
  const { id: fieldId, xpath } = field;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath, fieldId }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const result = { id: "ack-1", kind: "result", name: "Ack", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode, fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath, fieldId }, destFieldRef: { xpath, fieldId } }] };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, { method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ matchRules: [matchRule], responseActions: [result] }) });
  if (saved.status !== 200) throw new Error(`stub revision not saved: ${JSON.stringify(saved.body)}`);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, { method: "POST", headers: { "if-match": saved.body.etag }, body: "{}" });
  if (published.status !== 200) throw new Error(`stub revision not published: ${JSON.stringify(published.body)}`);
  return { id: stub.id, name };
}

export const consumerStatus = async (stubId: string) => (await apiJson<{ status: string }>(`/api/v1/data-responders/${stubId}/consumer-status`)).body.status;
export const runCase = (caseId: string, body: Record<string, unknown> = {}) => apiJson<{ run: Run }>(`/api/v1/test-cases/${caseId}/run`, { method: "POST", body: JSON.stringify({ count: 1, ...body }) });
export const setupUsedOf = async (runId: string) => (await apiJson<{ setup_used: SetupUsed | null }>(`/api/v1/runs/${runId}`)).body.setup_used;
