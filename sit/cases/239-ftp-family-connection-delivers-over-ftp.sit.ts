// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// A saved FTP connection (stored as channel "file", family "ftp") delivers over FTP: a test case run and a data feeder
// run through it upload the stored message to the FTP server (externalSystems.ts deliveryChannelFor, the fix this case
// pins; unit-tested in tests/ftp-family-delivery-channel.test.ts). When the stack has an FTP server, an FTP data
// responder polling the connection's directory must receive exactly that message: it matches the file and echoes every
// field back in a receipt, and the echo is compared with the stored message. When the stack has none, the delivery has
// the status the stack gives an unconfigured channel (expectedDeliveryStatus) and nothing failed. Which branch ran is
// a test diagnostic; with SIT_REQUIRE_TRANSPORTS naming ftp the unconfigured branch fails (sit/lib deliveryBranch).
//
// The connection has no payload format, so the stored {name, format, content} wrapper is what travels (and what the
// run validates): the message type of this case has exactly those three fields.
//
// The plain file channel: a file-channel connection of another family (here family "api") keeps channel "file"
// (deliveryChannelFor), and its adapter (delivery.ts FileAdapter) uploads nothing: it answers the unconfigured outcome
// ("simulated, not delivered: file:<n>") and never reaches the FTP server. The third test runs a case through such a
// connection and an ad hoc run on channel "file". (A PUT of family "file" is stored as family "ftp", externalSystems.ts
// familyFor, so "a file connection that is not FTP" can only be one of another family.)
//
// Everything this case creates in Sand Bench is removed in after(). The FTP server keeps the uploaded file (moved to
// "<directory>/processed/" by the responder) and the responder's receipt under "<directory>-replies/".
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, expectedDeliveryStatus, pollUntil } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { datasetWith, deliveryBranch, echoOf, echoResponder, newCase, newMessageType, onCleanup, runCase, runCleanups, type MessageType } from "../lib/caseSetupFixtures.ts";

type Etagged = { id: string; etag: string };
type RunDelivery = { channel: string; status: string; detail: string | null };

const LABEL = "SIT239";
const WRAPPER_FIELDS = ["name", "format", "content"].map((id) => ({ id, label: id, type: "text", required: true }));
// Each FTP poll, upload and reply signs in to the FTP server again, and an FTP sign-in can take seconds, so a case run
// and a feeder run over FTP get longer than the default request budget.
const RUN_REQUEST_MS = 120_000;
const FEEDER_RUN_MS = 60_000;

after(runCleanups);

/** A message type whose fields are the stored wrapper's, so the wrapper this connection sends is valid. */
const wrapperType = (): Promise<MessageType> => newMessageType(LABEL, WRAPPER_FIELDS);

/** A saved connection with a unique id, removed again after the run. Answers its id and what was stored. */
async function connection(body: Record<string, unknown>): Promise<{ id: string; channel: string; family: string }> {
  const id = correlationId("sit_239").replace(/-/g, "_");
  const saved = await apiJson<{ channel: string; family: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT",
    body: JSON.stringify({ queue: "", topic: "", endpoint: "", headers: {}, enabled: true, ...body }),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  onCleanup(() => apiJson(`/api/v1/external-systems/${id}`, { method: "DELETE" }));
  return { id, channel: saved.body.channel, family: saved.body.family };
}

/** An FTP-family connection whose endpoint is the directory dir (trailing slash: a generated file name per message). */
async function ftpConnection(dir: string): Promise<string> {
  const saved = await connection({ name: `SIT 239 FTP ${dir}`, kind: "file", channel: "file", family: "ftp", endpoint: `${dir}/` });
  assert.equal(saved.family, "ftp");
  return saved.id;
}

/** An FTP echo responder on dir: its receipt echoes every field to "<dir>-replies/" through ext_ftp. */
const ftpEchoResponder = (dir: string, type: MessageType) => echoResponder(LABEL, "ftp", dir, type, "ext_ftp", `${dir}-replies/`);

/** A stored wrapper message carrying a unique message id in its content. */
function storedMessage() {
  return { name: correlationId(`${LABEL}-message`), format: "json", content: JSON.stringify({ messageId: correlationId(`${LABEL}-MSG`), note: "FTP-family delivery" }) };
}

/** The echo of the one file the responder received; asserts it received exactly one. */
async function onlyEcho(stubId: string): Promise<Record<string, unknown> | null> {
  const { echo, received } = await echoOf(stubId);
  assert.equal(received, 1, "the responder received exactly one file");
  return echo;
}

test("A test case run against an FTP connection uploads the message to the FTP server", async (t) => {
  const dir = `/sit/${correlationId(LABEL)}`;
  const type = await wrapperType();
  const connectionId = await ftpConnection(dir);
  const message = storedMessage();
  const caseId = await newCase(LABEL, await datasetWith(LABEL, type.code, [message]), { setup: { target: { externalSystemId: connectionId } } });
  const expected = await deliveryBranch(t, "ftp");
  const stubId = expected === "acknowledged" ? await ftpEchoResponder(dir, type) : null;

  const run = await runCase(caseId, {}, { signal: AbortSignal.timeout(RUN_REQUEST_MS) });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const deliveries = await apiJson<{ data: RunDelivery[] }>(`/api/v1/runs/${run.body.run.runId}/deliveries`);
  assert.equal(deliveries.body.data.length, 1, JSON.stringify(deliveries.body));
  const [delivery] = deliveries.body.data;
  assert.ok(delivery, JSON.stringify(deliveries.body));
  assert.equal(delivery.channel, "ftp", "an FTP-family connection is delivered on the ftp channel, not the file channel");

  if (expected !== "acknowledged") {
    assert.equal(delivery.status, expected);
    if (expected === "simulated") assert.equal((run.body.run.totals as Record<string, number>).failed, 0, "nothing failed");
    return;
  }
  assert.equal(delivery.status, "acknowledged", JSON.stringify(delivery));
  assert.ok(delivery.detail?.startsWith(`${dir}/`), `uploaded under the connection's directory: ${delivery.detail}`);
  assert.ok(stubId, "the echo responder was set up");
  assert.deepEqual(await onlyEcho(stubId), message, "the responder received exactly the stored message");
});

test("A data feeder run against an FTP connection uploads the message to the FTP server", async (t) => {
  const dir = `/sit/${correlationId(LABEL)}`;
  const type = await wrapperType();
  const connectionId = await ftpConnection(dir);
  const message = storedMessage();
  const datasetId = await datasetWith(LABEL, type.code, [message]);
  const expected = await deliveryBranch(t, "ftp");
  const stubId = expected === "acknowledged" ? await ftpEchoResponder(dir, type) : null;

  const feeder = await apiJson<Etagged>("/api/v1/data-feeders", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId(`${LABEL}-feeder`), description: "SIT 239: a data feeder run through an FTP-family connection",
      datasets: [{ datasetId, weight: 100 }], repeatCount: 1, sendOrder: "sequential", externalSystemId: connectionId,
      windowStart: new Date(Date.now() + 60_000).toISOString(), windowEnd: new Date(Date.now() + 62_000).toISOString(),
      pacing: { mode: "fixed", intervalSeconds: 0.01 }, spikes: [], seed: 1,
    }),
  });
  assert.equal(feeder.status, 201, JSON.stringify(feeder.body));
  onCleanup(async () => {
    const row = await apiJson<{ etag: string; status: string }>(`/api/v1/data-feeders/${feeder.body.id}`);
    if (row.status === 200 && row.body.status !== "archived") await apiJson(`/api/v1/data-feeders/${feeder.body.id}/archive`, { method: "POST", headers: { "if-match": row.body.etag }, body: "{}" });
  });
  const started = await apiJson<{ id: string }>(`/api/v1/data-feeders/${feeder.body.id}/runs`, { method: "POST", body: JSON.stringify({ startMode: "now" }) });
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const finished = await pollUntil(
    () => apiJson<{ status: string; sent: number; failed: number; blocked: number }>(`/api/v1/data-feeder-runs/${started.body.id}`),
    (result) => ["completed", "failed", "cancelled"].includes(result.body.status),
    { timeoutMs: FEEDER_RUN_MS, intervalMs: 250 },
  );
  assert.equal(finished.body.status, "completed", JSON.stringify(finished.body));
  assert.equal(finished.body.sent, 1, JSON.stringify(finished.body));
  assert.equal(finished.body.failed, 0, "nothing failed");
  if (expected !== "acknowledged") return;
  assert.ok(stubId, "the echo responder was set up");
  assert.deepEqual(await onlyEcho(stubId), message, "the responder received exactly the stored message");
});

test("A run on the plain file channel is not uploaded to the FTP server", async () => {
  const expected = await expectedDeliveryStatus("file");

  // A case run through a saved file-channel connection of another family: it keeps channel "file" (deliveryChannelFor).
  const type = await wrapperType();
  const saved = await connection({ name: "SIT 239 file channel, family api", kind: "file", channel: "file", family: "api", endpoint: "/sit-239/file" });
  assert.deepEqual([saved.channel, saved.family], ["file", "api"], "a file-channel connection of family api is stored as it is");
  const caseId = await newCase(LABEL, await datasetWith(LABEL, type.code, [storedMessage()]), { setup: { target: { externalSystemId: saved.id } } });
  const run = await runCase(caseId, {}, { signal: AbortSignal.timeout(RUN_REQUEST_MS) });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const deliveries = await apiJson<{ data: RunDelivery[] }>(`/api/v1/runs/${run.body.run.runId}/deliveries`);
  assert.equal(deliveries.body.data.length, 1, JSON.stringify(deliveries.body));
  const [viaConnection] = deliveries.body.data;
  assert.ok(viaConnection, JSON.stringify(deliveries.body));
  assert.equal(viaConnection.channel, "file", "a file-channel connection that is not FTP is delivered on the file channel");
  assert.equal(viaConnection.status, expected, JSON.stringify(viaConnection));
  if (expected === "simulated") assert.match(String(viaConnection.detail), /file:\d+$/, "the file adapter's own record, not an FTP path");

  // An ad hoc run on channel "file".
  const adHoc = await apiJson<{ delivery: { sent: number; simulated: number; failed: number; blocked: number; results: Array<{ channel: string; status: string; detail?: string }> } }>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({ messageTypeCode: ENV.messageTypeCode, count: 1, channel: "file", seed: correlationId(`${LABEL}-seed`) }),
  });
  assert.equal(adHoc.status, 202, JSON.stringify(adHoc.body));
  const [result] = adHoc.body.delivery.results;
  assert.equal(result?.channel, "file");
  assert.equal(result?.status, expected, JSON.stringify(result));
  assert.equal(adHoc.body.delivery.sent, 0, "the file channel never uploads");
  if (expected === "simulated") {
    assert.equal(adHoc.body.delivery.failed, 0, "nothing failed");
    assert.match(String(result?.detail), /file:\d+$/, "the file adapter's own record, not an FTP path");
  }
});
