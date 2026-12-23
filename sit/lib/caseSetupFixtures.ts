import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { apiJson, correlationId, expectedDeliveryStatus, pollUntil } from "./client.ts";
import { ENV } from "./env.ts";

// Fixtures the case-setup SIT cases share (225 case-setup-run, 226 case-steps-run, 239 to 241 connection round trips):
// a message type, a dataset of stored messages, a test case with a setup, a published api responder stub that is NOT
// answering yet, an echo responder on a queue or directory, and the run calls. Everything a case creates is removed
// again by `runCleanups`, which the case registers with node:test's `after`.

type Etagged = { id: string; etag: string };
export type Run = { runId: string; status: string; result: string; reason?: string; totals: { generated: number } };
export type SetupUsed = {
  target: { source: string; externalSystemId?: string; overriddenExternalSystemId?: string };
  responders: Array<{ stubId: string; name?: string; was: string; activated: boolean; stopAfter: boolean; inboundIds?: string[] }>;
  feeder: { feederId: string; runId?: string } | null;
};
type StubRevision = { id: string; etag: string; apiToken?: string | null };
export type Field = { id: string; xpath: string };
export type MessageType = { code: string; fields: Field[] };
export type StoredMessage = { name: string; format: string; content: string };
type ResponderDelivery = { status: string; responseBody: Record<string, unknown> | null };

/** The longest an echo responder's consumer may take to start polling, and then to answer the message. */
export const ECHO_WAIT_MS = 120_000;

const cleanups: Array<() => Promise<void>> = [];
export async function runCleanups(): Promise<void> {
  for (const clean of cleanups.reverse()) await clean().catch(() => undefined);
}
/** Registers one more removal for runCleanups, which runs them last-registered first. */
export function onCleanup(clean: () => Promise<unknown>): void {
  cleanups.push(async () => { await clean(); });
}

export async function newDataset(label: string): Promise<string> {
  const created = await apiJson<Etagged>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: correlationId(`${label}-ds`), messageTypeCode: ENV.messageTypeCode }) });
  if (created.status >= 300) throw new Error(`dataset not created: ${JSON.stringify(created.body)}`);
  cleanups.push(async () => { await apiJson(`/api/v1/datasets/${created.body.id}`, { method: "DELETE", headers: { "if-match": created.body.etag } }); });
  return created.body.id;
}

/** A json message type of the given fields (id, label, type, required), with its stored field paths. */
export async function newMessageType(label: string, fields: Array<Record<string, unknown>>): Promise<MessageType> {
  const code = correlationId(`${label}.type`).toLowerCase();
  const created = await apiJson("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({ code, name: `${label} message type`, familyCode: "custom", version: "1", format: "json", fields }),
  });
  assert.equal(created.status, 200, `message type: ${JSON.stringify(created.body)}`);
  cleanups.push(async () => { await apiJson(`/api/v1/message-types/${encodeURIComponent(code)}`, { method: "DELETE" }); });
  const stored = await apiJson<{ data: Field[] }>(`/api/v1/message-types/${encodeURIComponent(code)}/fields`);
  return { code, fields: stored.body.data };
}

/** A dataset of message type typeCode holding exactly the stored messages given. */
export async function datasetWith(label: string, typeCode: string, messages: StoredMessage[]): Promise<string> {
  const dataset = await apiJson<Etagged>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: correlationId(`${label}-ds`), messageTypeCode: typeCode }) });
  assert.equal(dataset.status, 200, JSON.stringify(dataset.body));
  cleanups.push(async () => {
    // Adding the messages changed the dataset's etag, so delete with the current one.
    const fresh = await apiJson<{ etag: string }>(`/api/v1/datasets/${dataset.body.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/datasets/${dataset.body.id}`, { method: "DELETE", headers: { "if-match": fresh.body.etag } });
  });
  const added = await apiJson<{ stored: number }>(`/api/v1/datasets/${dataset.body.id}/messages`, { method: "POST", body: JSON.stringify({ messages }) });
  assert.equal(added.body.stored, messages.length, JSON.stringify(added.body));
  return dataset.body.id;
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

/** Registers the removal of a responder the case created: its consumer is stopped, then the responder archived. */
export function stopAndArchiveAfter(stubId: string): void {
  cleanups.push(async () => {
    await apiJson(`/api/v1/data-responders/${stubId}/stop`, { method: "POST", body: "{}" });
    const row = await apiJson<{ status: string; etag: string }>(`/api/v1/data-responders/${stubId}`);
    if (row.status === 200 && row.body.status !== "archived") await apiJson(`/api/v1/data-responders/${stubId}/archive`, { method: "POST", headers: { "if-match": row.body.etag }, body: "{}" });
  });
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

/**
 * An active data responder of technology on topic (a queue or a directory): a message carrying the type's first field
 * matches, and a receipt echoes every field of the type to replyTo through connection replyVia. It answers once its
 * consumer polls, which echoOf waits for, so the message may be sent while the consumer is still connecting.
 */
export async function echoResponder(label: string, technology: "mq" | "ftp", topic: string, type: MessageType, replyVia: string, replyTo: string): Promise<string> {
  const stub = (await apiJson<Etagged>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: correlationId(`${label}-responder`), technology, topic }) })).body;
  stopAndArchiveAfter(stub.id);
  const ref = (field: Field) => ({ xpath: field.xpath, fieldId: field.id });
  const first = type.fields[0];
  assert.ok(first, "the echoed message type has no fields");
  const draft = (await apiJson<Etagged>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const receipt = {
    id: "echo-1", kind: "receipt", name: "Echo every field", deliveryMode: "immediate", messageTypeCode: type.code,
    destination: { kind: "externalSystem", externalSystemId: replyVia, topic: replyTo },
    fieldMappings: type.fields.map((field) => ({ kind: "fieldRef", sourceFieldRef: ref(field), destFieldRef: ref(field) })),
  };
  const saved = await apiJson<Etagged>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag },
    body: JSON.stringify({ topic, matchRules: [{ name: `${first.id} present`, condition: { kind: "compare", path: ref(first), operator: "exists" }, messageTypeCode: type.code }], responseActions: [receipt] }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const published = await apiJson(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, { method: "POST", headers: { "if-match": saved.body.etag }, body: "{}" });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const activated = await apiJson(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  return stub.id;
}

/**
 * What an echo responder sent back: the echo of the message whose messageId is given (any sent echo when none is
 * given), or null when none came in time, and how many messages the responder received in all.
 */
export async function echoOf(stubId: string, messageId?: string): Promise<{ echo: Record<string, unknown> | null; received: number }> {
  const polling = await pollUntil(
    () => apiJson<{ status: string }>(`/api/v1/data-responders/${stubId}/consumer-status`),
    (result) => result.body.status === "polling",
    { timeoutMs: ECHO_WAIT_MS, intervalMs: 500 },
  );
  assert.equal(polling.body.status, "polling", "the responder's consumer never started polling");
  const mine = (rows: ResponderDelivery[] = []) => rows.find((d) => d.status === "sent" && (messageId === undefined || d.responseBody?.messageId === messageId));
  const deliveries = await pollUntil(
    () => apiJson<{ data: ResponderDelivery[] }>(`/api/v1/data-responders/${stubId}/deliveries`),
    (result) => Boolean(mine(result.body.data)),
    { timeoutMs: ECHO_WAIT_MS, intervalMs: 500 },
  );
  return { echo: mine(deliveries.body.data)?.responseBody ?? null, received: deliveries.body.data?.length ?? 0 };
}

/** The channels SIT_REQUIRE_TRANSPORTS names (comma-separated): on this stack they must deliver for real. */
export function requiredTransports(env: NodeJS.ProcessEnv = process.env): string[] {
  return String(env.SIT_REQUIRE_TRANSPORTS || "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
}

/**
 * The delivery status a run on channel must report here (expectedDeliveryStatus), written as a test diagnostic
 * ("branch: configured" or "branch: simulated"). A channel SIT_REQUIRE_TRANSPORTS names must be configured: on such a
 * stack the simulated branch fails instead of passing.
 */
export async function deliveryBranch(t: TestContext, channel: string): Promise<"acknowledged" | "simulated" | "failed"> {
  const expected = await expectedDeliveryStatus(channel);
  t.diagnostic(`branch: ${expected === "acknowledged" ? "configured" : expected === "simulated" ? "simulated" : "unconfigured (failed)"} (${channel})`);
  if (requiredTransports().includes(channel)) {
    assert.equal(expected, "acknowledged", `SIT_REQUIRE_TRANSPORTS names ${channel}, but this stack does not list it as configured (/ready)`);
  }
  return expected;
}

export const consumerStatus = async (stubId: string) => (await apiJson<{ status: string }>(`/api/v1/data-responders/${stubId}/consumer-status`)).body.status;
/** Runs a case. init can carry a longer signal for runs that wait on a slow transport (the default is ENV.requestTimeoutMs). */
export const runCase = (caseId: string, body: Record<string, unknown> = {}, init: RequestInit = {}) => apiJson<{ run: Run }>(`/api/v1/test-cases/${caseId}/run`, { method: "POST", body: JSON.stringify({ count: 1, ...body }), ...init });
export const setupUsedOf = async (runId: string) => (await apiJson<{ setup_used: SetupUsed | null }>(`/api/v1/runs/${runId}`)).body.setup_used;
