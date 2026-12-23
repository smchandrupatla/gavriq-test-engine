// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// A connection's payload format applies on API, MQ and FTP, not only on Kafka: a stored dataset message whose format is
// exactly "xml" or "json" goes out as its own content when the connection names a payload format, and as the stored
// {name, format, content} wrapper when it names none (payloadEncoding.ts sentAsContent, delivery.ts wireBodyFor;
// unit-tested in tests/payload-format-all-channels.test.ts). A run validates what it will send, so the typed message
// type of the content tests is checked against the content, and the wrapper test uses a type of the wrapper's fields.
//
// API: the receiver is an HTTP recorder this case opens inside its own process, at its own address on the stack's
// network (SIT_SELF_HOST, else the first non-internal IPv4 address), so the case must run on that network (as
// infra/integration/sandbench/sit.mjs and the Test Engine run it). A data responder's inbound route cannot stand in:
// it parses JSON only and answers 415 to an XML body. The recorder keeps the exact bytes and the content type.
// MQ and FTP: a data responder on the connection's queue or directory receives the message and echoes every field of
// the type back in a receipt; the echo must equal the stored content (a wrapper would not even match). When the stack
// has no MQ or FTP server, the delivery has the status the stack gives an unconfigured channel and nothing failed. Which
// branch ran is a test diagnostic; with SIT_REQUIRE_TRANSPORTS naming the channel the unconfigured branch fails.
//
// Everything this case creates in Sand Bench is removed in after(). Left on the transports: the MQ echo on DEV.QUEUE.2
// (the reply queue case 127 also uses), the uploaded FTP file under "<directory>/processed/" and its echo under
// "<directory>-replies/".
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import { apiJson, correlationId } from "../lib/client.ts";
import { datasetWith, deliveryBranch, echoOf, echoResponder, newCase, newMessageType, onCleanup, runCase, runCleanups, type MessageType } from "../lib/caseSetupFixtures.ts";

type Stored = { name: string; format: string; content: string };
type RunDelivery = { channel: string; status: string; detail: string | null };
type Recorded = { contentType: string; body: string };

const LABEL = "SIT240";
const MQ_QUEUE = "DEV.QUEUE.3"; // pre-created by the IBM MQ developer image; no other case reads it
const MQ_REPLY_QUEUE = "DEV.QUEUE.2"; // a different queue, so the echo is never read back as input
const PAYMENT_FIELDS = [
  { id: "messageId", label: "Message id", type: "text", required: true },
  { id: "amount", label: "Amount", type: "amount", required: true },
  { id: "currency", label: "Currency", type: "currency", required: true },
];
const WRAPPER_FIELDS = ["name", "format", "content"].map((id) => ({ id, label: id, type: "text", required: true }));
// An FTP or MQ run may sign in to a slow server, so a case run gets longer than the default request budget.
const RUN_REQUEST_MS = 120_000;

after(runCleanups);

/** A message type with the given fields, removed again after the run. */
const messageType = (fields: Array<Record<string, unknown>>): Promise<MessageType> => newMessageType(LABEL, fields);

/** A saved connection with a unique id, removed again after the run. */
async function connection(body: Record<string, unknown>): Promise<string> {
  const id = correlationId("sit_240").replace(/-/g, "_");
  const saved = await apiJson(`/api/v1/external-systems/${id}`, { method: "PUT", body: JSON.stringify({ queue: "", topic: "", endpoint: "", headers: {}, enabled: true, ...body }) });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  onCleanup(() => apiJson(`/api/v1/external-systems/${id}`, { method: "DELETE" }));
  return id;
}

/** A test case targeting connectionId whose dataset holds the one stored message given. Answers the case id. */
async function caseSending(type: MessageType, message: Stored, connectionId: string): Promise<string> {
  return newCase(LABEL, await datasetWith(LABEL, type.code, [message]), { setup: { target: { externalSystemId: connectionId } } });
}

/** Runs the case and answers its one delivery row and the run's totals. */
async function runOnce(caseId: string): Promise<{ delivery: RunDelivery; totals: Record<string, number> }> {
  const run = await runCase(caseId, {}, { signal: AbortSignal.timeout(RUN_REQUEST_MS) });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const rows = await apiJson<{ data: RunDelivery[] }>(`/api/v1/runs/${run.body.run.runId}/deliveries`);
  assert.equal(rows.body.data.length, 1, JSON.stringify(rows.body));
  const [delivery] = rows.body.data;
  assert.ok(delivery, JSON.stringify(rows.body));
  return { delivery, totals: run.body.run.totals as Record<string, number> };
}

/** This process's address on the stack's network, where the Sand Bench API can reach the recorder. */
function selfAddress(): string {
  if (process.env.SIT_SELF_HOST) return process.env.SIT_SELF_HOST;
  const found = Object.values(os.networkInterfaces()).flat().find((nic) => nic && nic.family === "IPv4" && !nic.internal);
  assert.ok(found, "no network address the Sand Bench API could reach this case at (set SIT_SELF_HOST)");
  return found.address;
}

/** An HTTP endpoint in this process that keeps every request's body and content type and answers 200. */
async function recorder(): Promise<{ endpoint: string; received: Recorded[] }> {
  const received: Recorded[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      received.push({ contentType: String(req.headers["content-type"] || ""), body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"received":true}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  onCleanup(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { endpoint: `http://${selfAddress()}:${(server.address() as AddressInfo).port}/sit-240`, received };
}

/** A stored json payment with a unique message id. */
function storedPayment(): Stored {
  return { name: correlationId(`${LABEL}-payment`), format: "json", content: JSON.stringify({ messageId: correlationId(`${LABEL}-MSG`), amount: 1250.5, currency: "EUR" }) };
}

/** Sends a stored json payment through a json-format connection on a broker channel and checks what the responder got. */
async function brokerRoundTrip(t: TestContext, channel: "mq" | "ftp", connectionBody: Record<string, unknown>, topic: string, replyVia: string, replyTo: string) {
  const type = await messageType(PAYMENT_FIELDS);
  const message = storedPayment();
  const caseId = await caseSending(type, message, await connection({ ...connectionBody, payloadFormat: "json" }));
  const expected = await deliveryBranch(t, channel);
  const stubId = expected === "acknowledged" ? await echoResponder(LABEL, channel, topic, type, replyVia, replyTo) : null;

  const { delivery, totals } = await runOnce(caseId);
  assert.equal(delivery.channel, channel);
  assert.equal(delivery.status, expected, JSON.stringify(delivery));
  if (expected !== "acknowledged") {
    if (expected === "simulated") assert.equal(totals.failed, 0, "nothing failed");
    return;
  }
  const content = JSON.parse(message.content) as Record<string, unknown>;
  assert.ok(stubId, "the echo responder was set up");
  assert.deepEqual((await echoOf(stubId, String(content.messageId))).echo, content, "the responder received exactly the stored content, not the wrapper");
}

test("An API connection with payload format xml posts the stored XML itself", async () => {
  const sink = await recorder();
  const type = await messageType(PAYMENT_FIELDS);
  const xml = `<Payment><messageId>${correlationId(`${LABEL}-MSG`)}</messageId><amount>1250.50</amount><currency>EUR</currency></Payment>`;
  const message = { name: correlationId(`${LABEL}-xml`), format: "xml", content: xml };
  const caseId = await caseSending(type, message, await connection({ name: "SIT 240 API xml", kind: "core", channel: "api", family: "api", endpoint: sink.endpoint, payloadFormat: "xml" }));

  const { delivery } = await runOnce(caseId);
  assert.equal(delivery.status, "acknowledged", JSON.stringify(delivery));
  assert.equal(sink.received.length, 1, "one message, one POST");
  const [post] = sink.received;
  assert.ok(post);
  assert.equal(post.body, xml, "the body is the stored XML itself");
  assert.match(post.contentType, /^application\/xml\b/);
});

test("An MQ connection with payload format json puts the stored JSON itself", async (t) => {
  await brokerRoundTrip(t, "mq", { name: "SIT 240 MQ json", kind: "core", channel: "mq", family: "mq", queue: MQ_QUEUE }, MQ_QUEUE, "ext_core", MQ_REPLY_QUEUE);
});

test("An FTP connection with payload format json uploads the stored JSON itself", async (t) => {
  const dir = `/sit/${correlationId(LABEL)}`;
  await brokerRoundTrip(t, "ftp", { name: "SIT 240 FTP json", kind: "file", channel: "file", family: "ftp", endpoint: `${dir}/` }, dir, "ext_ftp", `${dir}-replies/`);
});

test("A connection without a payload format still sends the wrapped message", async () => {
  const sink = await recorder();
  const type = await messageType(WRAPPER_FIELDS);
  const message = storedPayment();
  const caseId = await caseSending(type, message, await connection({ name: "SIT 240 API no format", kind: "core", channel: "api", family: "api", endpoint: sink.endpoint }));

  const { delivery } = await runOnce(caseId);
  assert.equal(delivery.status, "acknowledged", JSON.stringify(delivery));
  assert.equal(sink.received.length, 1, "one message, one POST");
  const [post] = sink.received;
  assert.ok(post);
  assert.deepEqual(JSON.parse(post.body), message, "the body is the {name, format, content} object as before");
  assert.match(post.contentType, /^application\/json\b/);
});
