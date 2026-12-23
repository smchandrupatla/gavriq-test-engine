// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Sand Bench as the test tool of SFS Enterprise (sanctions and fraud screening): a payment sent through a Sand Bench
// connection is screened by SFS, which stores its decision (BLOCK, ALERT or CLEAR), raises an alert and opens a case
// where its policy says so, and on Kafka, MQ and FTP sends the decision back. A creditor that is an exact entry of the
// active OFAC list (Ostrova Maritime Holding Co, OFAC-1001) scores 100 and is blocked; a creditor on no list is cleared.
//
// Needs the SFS of the integration environment (infra/integration/sandbench in the SFS repository, which runs these
// cases with sit.mjs): SIT_SFS_API_BASE is the SFS API as the Sand Bench API reaches it, SIT_SFS_INTAKE_KEY the machine
// key of POST /v1/intake/messages. Without SIT_SFS_API_BASE every test skips: SFS is not part of the environment. SFS is
// read as its dev persona admin (POST /v1/auth/dev-login), which exists only on an SFS started with PLATFORM_ENV=dev.
//
// Decisions coming back: a Sand Bench data responder on the decisions destination (topic sfs.screening.decisions,
// queue SFS.SCREENING.DECISIONS, directory /sfs/outbound/) must receive exactly one decision carrying the message id;
// the case run judges that itself with a responder_received assertion on the decision's message id. A queue message
// or a file is taken by one reader only, so when an active responder already listens on that destination (the standing
// responders of the SFS proving pack, sfs_decisions_*) the case uses it and leaves it as it is; only when there is
// none does it create, and afterwards stop and archive, its own. Which one ran is written as a test diagnostic.
//
// What stays behind: every message is real data in SFS (decision, alert, case): its message id is SIT241-<unique> so
// it never collides with anything else, and its creditor account is unique so no velocity rule counts it with other
// payments. The Sand Bench objects this case creates are removed in after(); its run records stay, as every run's do.
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, pollUntil } from "../lib/client.ts";
import { datasetWith, newCase, newMessageType, onCleanup, runCleanups, stopAndArchiveAfter } from "../lib/caseSetupFixtures.ts";

type Etagged = { id: string; etag: string };
type Stored = { name: string; format: string; content: string };
type Channel = "kafka" | "mq" | "ftp";
type Stub = { id: string; name: string; technology: string; topic?: string | null; status: string };
type SfsRecord = { message_id: string; status: string; decision: string; alert_id: string | null; case_id: string | null; transaction_id: string; channel: string };
type StoredAssertion = { assertion_type: string; verdict: string; reason: string | null };

const LABEL = "SIT241";
const SFS = (process.env.SIT_SFS_API_BASE || "").replace(/\/$/, "");
const SFS_KEY = process.env.SIT_SFS_INTAKE_KEY || "";
const SKIP_REASON = "SFS is not part of this environment";
const LISTED_CREDITOR = "Ostrova Maritime Holding Co"; // scenarios/watchlists.json OFAC-1001, an exact entry
const CLEAN_CREDITOR = "Millbrook Supplies GmbH"; // on no list
// SFS answers within a second over API; its FTP connector needs two polls a second apart to see a stable file, and an
// FTP sign-in can take seconds, so a decision over a broker can take tens of seconds.
const SFS_DECISION_MS = 120_000;
// The longest a responder assertion may wait (Sand Bench responderWait.ts MAX_WAIT_MS).
const RESPONDER_WAIT_MS = 120_000;
const RUN_REQUEST_MS = RESPONDER_WAIT_MS + 60_000;

/** Where SFS sends its decisions back, and where a decision names its message (one per FTP file: results[0]). */
const DECISIONS: Record<Channel, { technology: Channel; topic: string; messageIdPath: string }> = {
  kafka: { technology: "kafka", topic: "sfs.screening.decisions", messageIdPath: "$.message_id" },
  mq: { technology: "mq", topic: "SFS.SCREENING.DECISIONS", messageIdPath: "$.message_id" },
  ftp: { technology: "ftp", topic: "/sfs/outbound/", messageIdPath: "$.results[0].message_id" },
};

/** The fields of SFS's canonical payment that these payments carry (infra/integration/sandbench provision.mjs MESSAGE_FIELDS). */
const PAYMENT_FIELDS = [
  { id: "messageId", label: "Message id", type: "text", required: true },
  { id: "debtorName", label: "Debtor name", type: "name", required: true },
  { id: "debtorAccount", label: "Debtor account", type: "account" },
  { id: "debtorCountry", label: "Debtor country", type: "country" },
  { id: "creditorName", label: "Creditor name", type: "name", required: true },
  { id: "creditorAccount", label: "Creditor account", type: "account" },
  { id: "creditorCountry", label: "Creditor country", type: "country" },
  { id: "amount", label: "Amount", type: "amount", required: true },
  { id: "currency", label: "Currency", type: "currency", required: true },
  { id: "remittanceInfo", label: "Remittance information", type: "text" },
  { id: "paymentType", label: "Payment type", type: "text" },
];

after(runCleanups);

/** True, after marking the test skipped, when SFS is not part of the environment. */
function sfsAbsent(t: TestContext): boolean {
  if (SFS) {
    assert.ok(SFS_KEY, "SIT_SFS_API_BASE is set but SIT_SFS_INTAKE_KEY is not: the machine key of the SFS intake endpoint is needed");
    return false;
  }
  t.skip(SKIP_REASON);
  return true;
}

// ---- SFS ------------------------------------------------------------------------------------------------------------

let sfsToken: Promise<string> | null = null;

/** One request to SFS as its dev persona admin; a 429 (per-principal rate limit) waits for Retry-After and repeats. */
async function sfsGet<T>(path: string): Promise<{ status: number; body: T }> {
  sfsToken ??= fetch(`${SFS}/v1/auth/dev-login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "password" }), // dev-only synthetic
    signal: AbortSignal.timeout(30_000),
  }).then(async (res) => {
    const body = (await res.json().catch(() => ({}))) as { token?: string };
    if (res.status !== 200 || !body.token) throw new Error(`SFS dev sign-in failed: ${res.status}`);
    return body.token;
  }).catch((err: unknown) => {
    sfsToken = null; // a failed sign-in is tried again by the next request, not answered from the cache
    throw err;
  });
  const token = await sfsToken;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${SFS}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 429 && attempt < 20) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, Number(res.headers.get("retry-after")) || 1) * 1000));
      continue;
    }
    return { status: res.status, body: (await res.json().catch(() => ({}))) as T };
  }
}

/** SFS's full record of the message messageId received on channel, once SFS holds it (null when it never did). */
async function sfsRecord(messageId: string, channel: string, timeoutMs: number): Promise<SfsRecord | null> {
  const listed = await pollUntil(
    () => sfsGet<{ items?: Array<{ message_id: string; transaction_id: string }> }>(`/v1/intake/messages?q=${encodeURIComponent(messageId)}&channel=${channel}`),
    (result) => result.status === 200 && Boolean(result.body.items?.some((row) => row.message_id === messageId)),
    { timeoutMs, intervalMs: 1000 },
  );
  const row = listed.body.items?.find((item) => item.message_id === messageId);
  if (!row) return null;
  const full = await sfsGet<SfsRecord>(`/v1/intake/messages/${encodeURIComponent(row.transaction_id)}`);
  assert.equal(full.status, 200, JSON.stringify(full.body));
  return full.body;
}

// ---- Sand Bench -----------------------------------------------------------------------------------------------------

/** A message type of the payment fields, removed again after the run. */
const paymentType = async (): Promise<string> => (await newMessageType(LABEL, PAYMENT_FIELDS)).code;

/** A stored json payment with a unique message id and creditor account; listed: the creditor is on the OFAC list. */
function payment(listed: boolean): { messageId: string; stored: Stored } {
  const messageId = correlationId(LABEL);
  const unique = messageId.slice(LABEL.length + 1).replace(/-/g, "").toUpperCase();
  const content = {
    messageId,
    debtorName: "Harbourview Trading Ltd", debtorAccount: "GB00SIT241DEBTOR01", debtorCountry: "GB",
    creditorName: listed ? LISTED_CREDITOR : CLEAN_CREDITOR, creditorAccount: `${listed ? "CY" : "DE"}00S${unique}`, creditorCountry: listed ? "CY" : "DE",
    amount: 4825.5, currency: "EUR", remittanceInfo: "Invoice SIT-241", paymentType: "SEPA",
  };
  return { messageId, stored: { name: messageId, format: "json", content: JSON.stringify(content) } };
}

/** A saved connection with a unique id and payload format json, removed again after the run. */
async function connection(body: Record<string, unknown>): Promise<string> {
  const id = correlationId("sit_241").replace(/-/g, "_");
  const saved = await apiJson(`/api/v1/external-systems/${id}`, {
    method: "PUT",
    body: JSON.stringify({ kind: "sanctions", endpoint: "", queue: "", topic: "", headers: {}, enabled: true, payloadFormat: "json", ...body }),
  });
  assert.equal(saved.status, 200, "the connection could not be saved");
  onCleanup(() => apiJson(`/api/v1/external-systems/${id}`, { method: "DELETE" }));
  return id;
}

/** A test case over a dataset of the one stored message, with the extra case fields (setup, assertions). */
async function caseOf(typeCode: string, stored: Stored, extra: Record<string, unknown>): Promise<string> {
  return newCase(LABEL, await datasetWith(LABEL, typeCode, [stored]), extra);
}

/** Runs the case (it may wait for its responder assertions) and answers its one delivery and its stored assertions. */
async function runAndRead(caseId: string) {
  const run = await apiJson<{ run: { runId: string; result: string } }>(`/api/v1/test-cases/${caseId}/run`, {
    method: "POST", body: JSON.stringify({ count: 1 }), signal: AbortSignal.timeout(RUN_REQUEST_MS),
  });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const runId = run.body.run.runId;
  const deliveries = await apiJson<{ data: Array<{ channel: string; status: string; detail: string | null }> }>(`/api/v1/runs/${runId}/deliveries`);
  assert.equal(deliveries.body.data.length, 1, JSON.stringify(deliveries.body));
  const assertions = await apiJson<{ data: StoredAssertion[] }>(`/api/v1/runs/${runId}/assertions`);
  const [delivery] = deliveries.body.data;
  assert.ok(delivery, JSON.stringify(deliveries.body));
  return { result: run.body.run.result, delivery, assertions: assertions.body.data };
}

/** Whether a stub's consumer takes messages in now, or is being brought up. */
async function live(stubId: string): Promise<boolean> {
  const status = (await apiJson<{ status: string }>(`/api/v1/data-responders/${stubId}/consumer-status`)).body.status;
  return ["polling", "answering", "connecting"].includes(status);
}

const sameTopic = (a: string | null | undefined, b: string) => String(a || "").replace(/\/+$/, "") === b.replace(/\/+$/, "");

/**
 * The responder the case reads the decision from: an active stub already listening on the destination (it is used
 * and left as it is), else one this case creates with no rules, activates, and stops and archives after the run.
 */
async function decisionResponder(t: TestContext, channel: Channel): Promise<string> {
  const want = DECISIONS[channel];
  const stubs = (await apiJson<{ data: Stub[] }>("/api/v1/data-responders")).body.data;
  for (const stub of stubs.filter((s) => s.technology === want.technology && s.status === "active" && sameTopic(s.topic, want.topic))) {
    if (await live(stub.id)) {
      t.diagnostic(`decisions read through the standing responder ${stub.name} (${stub.id}) on ${want.topic}`);
      return stub.id;
    }
  }
  const stub = (await apiJson<Etagged>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: correlationId(`${LABEL}-decisions-${channel}`), technology: want.technology, topic: want.topic }) })).body;
  stopAndArchiveAfter(stub.id);
  const draft = (await apiJson<Etagged>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const saved = await apiJson<Etagged>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, { method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: want.topic, matchRules: [], responseActions: [] }) });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const published = await apiJson(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, { method: "POST", headers: { "if-match": saved.body.etag }, body: "{}" });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const activated = await apiJson(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  t.diagnostic(`no active responder listened on ${want.topic}: decisions read through this case's own responder ${stub.id}`);
  return stub.id;
}

/** Sends one listed-party payment over a broker channel and checks SFS's decision and the decision that came back. */
async function brokerRoundTrip(t: TestContext, channel: Channel, connectionBody: Record<string, unknown>) {
  const stubId = await decisionResponder(t, channel);
  const { messageId, stored } = payment(true);
  const caseId = await caseOf(await paymentType(), stored, {
    setup: { target: { externalSystemId: await connection(connectionBody) }, responders: [{ stubId, ensure: "answering" }] },
    assertions: [{
      assertionType: "responder_received", expression: stubId, severity: "ERROR",
      expected: { count: 1, mode: "exactly", path: DECISIONS[channel].messageIdPath, equals: messageId, timeoutMs: RESPONDER_WAIT_MS },
    }],
  });

  const { delivery, assertions } = await runAndRead(caseId);
  assert.equal(delivery.channel, channel);
  assert.equal(delivery.status, "acknowledged", JSON.stringify(delivery));

  const record = await sfsRecord(messageId, channel, SFS_DECISION_MS);
  assert.ok(record, `SFS holds no ${channel} message ${messageId} after ${SFS_DECISION_MS} ms`);
  assert.equal(record.status, "processed");
  assert.equal(record.decision, "BLOCK", "a payment to an exact OFAC entry is blocked");
  assert.ok(record.alert_id, "the block raised an alert");

  const received = assertions.find((a) => a.assertion_type === "responder_received");
  assert.equal(received?.verdict, "pass", `the decision carrying ${messageId} did not come back exactly once: ${received?.reason}`);
}

/** Sends one payment over the SFS REST intake and answers SFS's record of it; Sand Bench's delivery must be a 200. */
async function apiRoundTrip(listed: boolean): Promise<SfsRecord> {
  const { messageId, stored } = payment(listed);
  const connectionId = await connection({
    name: "SIT 241 SFS intake (REST)", channel: "api", family: "api", endpoint: `${SFS}/v1/intake/messages`,
    headers: { authorization: `Bearer ${SFS_KEY}` },
  });
  const caseId = await caseOf(await paymentType(), stored, {
    setup: { target: { externalSystemId: connectionId } },
    assertions: [{ assertionType: "http_status_equals", expression: "status", expected: 200, severity: "ERROR" }],
  });
  const { delivery, assertions } = await runAndRead(caseId);
  assert.equal(delivery.channel, "api");
  assert.equal(delivery.status, "acknowledged", JSON.stringify(delivery));
  const status = assertions.find((a) => a.assertion_type === "http_status_equals");
  assert.equal(status?.verdict, "pass", `SFS did not answer 200: ${status?.reason}`);
  const record = await sfsRecord(messageId, "api", 30_000);
  assert.ok(record, `SFS holds no api message ${messageId}`);
  assert.equal(record.status, "processed");
  return record;
}

test("A payment naming a listed party sent over the API is blocked by SFS and a case is opened", async (t) => {
  if (sfsAbsent(t)) return;
  const record = await apiRoundTrip(true);
  assert.equal(record.decision, "BLOCK");
  assert.ok(record.alert_id, "the block raised an alert");
  assert.ok(record.case_id, "the block opened a case");
});

test("A payment naming nobody on a list sent over the API is cleared by SFS", async (t) => {
  if (sfsAbsent(t)) return;
  const record = await apiRoundTrip(false);
  assert.equal(record.decision, "CLEAR");
  assert.equal(record.alert_id ?? null, null, "a cleared payment raises no alert");
  assert.equal(record.case_id ?? null, null, "a cleared payment opens no case");
});

test("A payment sent over Kafka is decided by SFS and the decision comes back on the decisions topic", async (t) => {
  if (sfsAbsent(t)) return;
  await brokerRoundTrip(t, "kafka", { name: "SIT 241 SFS intake (Kafka)", channel: "kafka", family: "kafka", topic: "sfs.payments.inbound" });
});

test("A payment sent over MQ is decided by SFS and the decision comes back on the decisions queue", async (t) => {
  if (sfsAbsent(t)) return;
  await brokerRoundTrip(t, "mq", { name: "SIT 241 SFS intake (MQ)", channel: "mq", family: "mq", queue: "SFS.SCREENING.IN" });
});

test("A payment sent over FTP is decided by SFS and a decision file comes back", async (t) => {
  if (sfsAbsent(t)) return;
  await brokerRoundTrip(t, "ftp", { name: "SIT 241 SFS intake (FTP)", channel: "file", family: "ftp", endpoint: "/sfs/inbound/" });
});
