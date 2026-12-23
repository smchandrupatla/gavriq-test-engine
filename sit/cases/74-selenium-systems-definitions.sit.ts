// Connections (/connections.html?tech=kafka|mq|ftp|api), driven through the browser and confirmed
// through the API: create one connection per technology, headers JSON, generated ids, family
// isolation (one screen per technology, no shared tabs), edit a row, delete a row, Save
// integration, dummy send and Test connection, Check broker connectivity, the count line.
// (Saved definitions are in 74b-*.)
//
// IMP-CONN002 (2026-11-09): this suite drove the retired /external-systems.html before the
// Connections consolidation (see docs/architecture/ADR-0009-connections-consolidation.md). It is
// rewritten here against the new screen rather than left to hit the redirect. Two capabilities the
// old page had -- the "connected external systems status" dashboard and the "Received from
// Testhub" inbound-events box -- were not carried over to Connections; EXT33/EXT34 below flag that
// as an open scope question (todo), not a defect this rewrite can fix.
//
// The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
// A case marked { todo } exposes a product defect or an open scope question: its assertion states what the
// page should do (or, for EXT33/EXT34, names the capability that is missing).
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  apiJson, saveShot, sharedBrowser, sleep, text, uniqueName, value, visible, waitFor as baseWaitFor, count,
} from "../lib/selenium/flow.mjs";
import {
  addConnection, allConnections, clickRowAction, connectionCell, connectionFromApi, destinationCell, dropConnection, familyOf,
  idsInConnectionsList, integration, lastCheckCell, openConnections, updateConnection,
} from "../lib/selenium/definitions.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

/** A busy shared machine makes pages slow, so every wait here allows 30 s unless a case says otherwise. */
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 30000, ...o });

type Sess = Awaited<ReturnType<typeof browser.signedIn>>;
type Body = (sess: Sess, t: TestContext) => Promise<void>;

/** One GUI case: skipped when Selenium is down, screenshotted when it fails. Named test on purpose (see header). */
function test(name: string, a: Body | { todo: string }, b?: Body) {
  const fn = (typeof a === "function" ? a : b) as Body;
  const opts = typeof a === "function" ? {} : a;
  nodeTest(name, opts, async (t) => {
    if (!(await browser.available(`sysdef-${name}`))) { t.skip(browser.reason); return; }
    const sess = await browser.signedIn();
    try { await fn(sess, t); }
    catch (error) { await saveShot(sess, `sysdef-${name}`); throw error; }
  });
}

const created: string[] = [];
after(async () => { for (const id of created) await dropConnection(id); });
function sysId(prefix = "sit_x") { const id = `${prefix}_${uniqueName("").toLowerCase()}`; created.push(id); return id; }

/** The connection the page just created: the create form always generates its own id
    (tech + timestamp), so the only way to find the new row is by name. */
async function findByName(name: string) {
  return (await allConnections()).find((s: { name: string }) => s.name === name) || null;
}

// ==========================================================================================
// EXT  Connections
// ==========================================================================================
test("EXT1 each technology's screen opens with a count line equal to the API's number of connections in that family", async (sess) => {
  for (const tech of ["kafka", "mq", "ftp", "api"] as const) {
    await openConnections(sess, browser, tech);
    const inFamily = (await allConnections()).filter((s: never) => familyOf(s) === tech);
    assert.equal(await text(sess, "#conn-status"), `${inFamily.length} ${tech === "mq" ? "MQ" : tech === "ftp" ? "FTP" : tech === "api" ? "API" : "Kafka"} connection${inFamily.length === 1 ? "" : "s"}.`);
    assert.equal((await idsInConnectionsList(sess)).length, inFamily.length);
  }
});

test("EXT2 create an MQ connection: host, queue manager, channel and queue reach the API and the row appears", async (sess) => {
  await openConnections(sess, browser, "mq");
  const name = `MQ ${sysId()}`;
  const status = await addConnection(sess, "mq", { name, host: "mq.sit.example", port: "1414", queueManager: "QM1", channel: "APP.SVRCONN", user: "sit", queue: "SIT.QUEUE.ONE" });
  assert.equal(status, `Created ${name}.`);
  const row = await findByName(name);
  assert.ok(row, "the connection must exist");
  assert.deepEqual([row.channel, row.queue, row.enabled], ["mq", "SIT.QUEUE.ONE", true]);
  assert.deepEqual(row.technicalDetails?.host, "mq.sit.example");
  assert.equal(row.technicalDetails?.queueManager, "QM1");
  assert.ok((await idsInConnectionsList(sess)).includes(row.id), "the new row is listed without a reload");
  assert.equal(await destinationCell(sess, row.id), "SIT.QUEUE.ONE");
});

test("EXT3 create a Kafka connection with a topic", async (sess) => {
  await openConnections(sess, browser, "kafka");
  const name = `Kafka ${sysId()}`;
  assert.equal(await addConnection(sess, "kafka", { name, endpoint: "http://broker:9092", topic: "sit.topic.one" }), `Created ${name}.`);
  const row = await findByName(name);
  assert.ok(row);
  assert.deepEqual([row.channel, row.topic, row.endpoint, row.family], ["kafka", "sit.topic.one", "http://broker:9092", "kafka"]);
});

test("EXT4 create an API connection with no queue or topic", async (sess) => {
  await openConnections(sess, browser, "api");
  const name = `Api ${sysId()}`;
  assert.equal(await addConnection(sess, "api", { name, endpoint: "http://receiver:8080/in" }), `Created ${name}.`);
  const row = await findByName(name);
  assert.ok(row);
  assert.deepEqual([row.channel, row.endpoint, row.queue, row.topic, row.family], ["api", "http://receiver:8080/in", "", "", "api"]);
});

test("EXT5 create an FTP connection: channel file belongs to the ftp family, protocol defaults to ftp", async (sess) => {
  await openConnections(sess, browser, "ftp");
  const name = `File ${sysId()}`;
  assert.equal(await addConnection(sess, "ftp", { name, host: "ftp.sit.example", remotePath: "/drop/inbound" }), `Created ${name}.`);
  const row = await findByName(name);
  assert.ok(row);
  assert.deepEqual([row.channel, row.family], ["file", "ftp"]);
  assert.equal(row.technicalDetails?.protocol, "ftp");
  assert.equal(row.technicalDetails?.remotePath, "/drop/inbound");
});

test("EXT6 the Kafka headers box starts with the desk's default target header and that header is saved when nothing is changed", async (sess) => {
  await openConnections(sess, browser, "kafka");
  assert.equal(await value(sess, "#f-headers"), '{"x-sandbench-target":"kafka-desk"}');
  const name = `Hdr ${sysId()}`;
  await addConnection(sess, "kafka", { name, endpoint: "/x" });
  assert.deepEqual((await findByName(name))?.headers, { "x-sandbench-target": "kafka-desk" });
});

test("EXT7 an unnamed connection is refused client-side, before any row is created (the form has no id field to leave empty)", async (sess) => {
  // IMP-CONN002: the old page let an admin type (or clear) a raw id; the new create form generates
  // one itself (tech + timestamp) and never exposes it as a field, so the "empty id" scenario this
  // case used to cover no longer has a UI path. connections.js's shared submit handler also added a
  // guard that didn't exist before: every technology now refuses an empty Name before calling the
  // API at all ("A name is required."), so this proves that guard, not a successful empty-name save.
  await openConnections(sess, browser, "api");
  const before = new Set((await allConnections()).map((s: { id: string }) => s.id));
  const status = await addConnection(sess, "api", { name: "", endpoint: "/gen" });
  assert.equal(status, "A name is required.");
  const after = (await allConnections()).map((s: { id: string }) => s.id).filter((id: string) => !before.has(id));
  assert.equal(after.length, 0, `expected no new row, found ${JSON.stringify(after)}`);
});

test("EXT8 invalid headers JSON is refused and nothing is created", async (sess) => {
  // IMP-CONN002 fixed the old defect (external-systems.html swallowed the JSON parse error and
  // still reported "created"): connections.js's payloadFromForm() now throws before any API call.
  await openConnections(sess, browser, "kafka");
  const name = `Bad ${sysId()}`;
  const status = await addConnection(sess, "kafka", { name, endpoint: "/bad", headers: '{"broken":' });
  assert.equal(await findByName(name), null, `a connection with unreadable headers was stored (status: "${status}")`);
  assert.match(status, /^Not created: .*not valid JSON/);
});

test("EXT9 Create always generates a fresh id, so repeated Creates never silently overwrite an existing connection", async (sess) => {
  // IMP-CONN002: the old "creating with an id that already exists silently replaces it" defect
  // can no longer happen through this screen -- there is no id field to reuse; every Create click
  // mints a new tech+timestamp id. This proves that guarantee instead of the old defect.
  await openConnections(sess, browser, "api");
  const nameA = `First ${sysId()}`;
  await addConnection(sess, "api", { name: nameA, endpoint: "/first" });
  const nameB = `Second ${sysId()}`;
  await addConnection(sess, "api", { name: nameB, endpoint: "/second" });
  const rowA = await findByName(nameA);
  const rowB = await findByName(nameB);
  assert.ok(rowA && rowB, "both connections must exist");
  assert.notEqual(rowA!.id, rowB!.id, "the second Create must not reuse the first connection's id");
  assert.equal(rowA!.endpoint, "/first", "the first connection must be untouched by the second Create");
});

test("EXT10 a connection name with markup is shown as text and stored as typed", async (sess) => {
  await openConnections(sess, browser, "api");
  const name = `<i id="sit-inj">x</i> & 'q' "d" ${sysId("sit_x")}`;
  await addConnection(sess, "api", { name, endpoint: "/esc" });
  const row = await findByName(name);
  assert.ok(row);
  assert.equal(await count(sess, "#sit-inj"), 0, "the markup must not become elements");
  const shown = await connectionCell(sess, row.id, "Name");
  assert.ok(String(shown).includes(name), `row text was ${shown}`);
});

test("EXT11 each technology's screen lists only its own family's connections, never another's", async (sess) => {
  const ids: Record<string, string> = {};
  for (const [tech, channel, extra] of [["mq", "mq", { queue: "SIT.ISO" }], ["kafka", "kafka", { topic: "sit.iso" }], ["ftp", "ftp", {}], ["api", "api", {}]] as const) {
    await openConnections(sess, browser, tech);
    const name = `Iso ${tech} ${sysId()}`;
    await addConnection(sess, tech, { name, endpoint: "/iso", ...extra });
    ids[tech] = (await findByName(name))!.id;
  }
  for (const tech of ["mq", "kafka", "ftp", "api"] as const) {
    await openConnections(sess, browser, tech);
    const listed = await idsInConnectionsList(sess);
    assert.ok(listed.includes(ids[tech]), `${tech}'s own connection is missing from its own screen`);
    for (const other of (["mq", "kafka", "ftp", "api"] as const).filter((x) => x !== tech)) {
      assert.ok(!listed.includes(ids[other]), `${other}'s connection leaked into the ${tech} screen`);
    }
  }
});

test("EXT16 the Destination column shows the queue, topic or endpoint of each row", async (sess) => {
  await openConnections(sess, browser, "mq");
  const name = `Col ${sysId()}`;
  await addConnection(sess, "mq", { name, queue: "SIT.SHOWN" });
  const row = await findByName(name);
  assert.ok(row);
  assert.equal(await destinationCell(sess, row.id), "SIT.SHOWN");
});

test("EXT17 edit a connection's host, queue and headers and click Save changes: the API holds the new values", async (sess) => {
  await openConnections(sess, browser, "mq");
  const name = `Edit ${sysId()}`;
  await addConnection(sess, "mq", { name, host: "old.example", queue: "OLD.Q" });
  const id = (await findByName(name))!.id;
  const status = await updateConnection(sess, "mq", id, { host: "new.example", queue: "NEW.Q" });
  assert.equal(status, `Updated ${name}.`);
  const row = await connectionFromApi(id);
  assert.equal(row?.queue, "NEW.Q");
  assert.equal(row?.technicalDetails?.host, "new.example");
  await openConnections(sess, browser, "mq");
  assert.equal(await destinationCell(sess, id), "NEW.Q");
});

test("EXT18 editing a connection's technical fields without touching Name keeps the name", async (sess) => {
  // IMP-CONN002: unlike the old inline-edit row (which had no name field at all), the new Edit
  // form does let an admin change the name deliberately -- that's an intentional improvement, not
  // a defect. This proves the name is only ever changed when the admin actually edits it.
  await openConnections(sess, browser, "api");
  const name = `Keep ${sysId()}`;
  await addConnection(sess, "api", { name, endpoint: "/a" });
  const id = (await findByName(name))!.id;
  await updateConnection(sess, "api", id, { endpoint: "/b" });
  assert.equal((await connectionFromApi(id))?.name, name);
});

test("EXT21 unreadable headers on Save changes are refused and the old headers stay", async (sess) => {
  // IMP-CONN002: the same fix as EXT8 (payloadFromForm throws before any API call) applies to the
  // Edit path too, since Create and Save changes share the same code.
  await openConnections(sess, browser, "kafka");
  const name = `Hd ${sysId()}`;
  await addConnection(sess, "kafka", { name, endpoint: "/h", headers: '{"keep":"me"}' });
  const id = (await findByName(name))!.id;
  const status = await updateConnection(sess, "kafka", id, { headers: "{not json" });
  assert.match(status, /^Not updated: .*not valid JSON/);
  assert.deepEqual((await connectionFromApi(id))?.headers, { keep: "me" }, "the good headers were overwritten");
});

test("EXT22 Delete removes the row at once and the API no longer lists it", async (sess) => {
  await openConnections(sess, browser, "api");
  const name = `Del ${sysId()}`;
  await addConnection(sess, "api", { name, endpoint: "/d" });
  const id = (await findByName(name))!.id;
  const total = (await allConnections()).length;
  await sess.exec("window.__sitConfirmed=false;window.confirm=()=>{window.__sitConfirmed=true;return true;};");
  await clickRowAction(sess, id, "Delete");
  await waitFor(async () => (await text(sess, "#conn-status")) === `Deleted ${name}.`, { message: "the deleted status" });
  assert.equal(await connectionFromApi(id), null);
  assert.equal((await allConnections()).length, total - 1);
  await waitFor(async () => !(await idsInConnectionsList(sess)).includes(id), { message: "the row to go" });
});

test("EXT23 Delete asks for confirmation and declining keeps the connection", async (sess) => {
  // IMP-CONN002 fixed the old defect (no confirmation dialog at all): connections.js's remove()
  // now calls window.confirm() before any DELETE request.
  await openConnections(sess, browser, "api");
  const name = `Ask ${sysId()}`;
  await addConnection(sess, "api", { name, endpoint: "/d" });
  const id = (await findByName(name))!.id;
  await sess.exec("window.__sitPrompted=null;window.confirm=(m)=>{window.__sitPrompted=m;return false;};");
  await clickRowAction(sess, id, "Delete");
  await sleep(400);
  const prompted = await sess.exec("return window.__sitPrompted;");
  assert.ok(prompted, "no confirmation prompt appeared before the delete");
  assert.ok(await connectionFromApi(id), "declining must keep the connection");
});

test("EXT24 deleting a connection stays deleted after reloading the screen", async (sess) => {
  await openConnections(sess, browser, "mq");
  const name = `Q ${sysId()}`;
  await addConnection(sess, "mq", { name, queue: "SIT.Q2" });
  const id = (await findByName(name))!.id;
  await sess.exec("window.confirm=()=>true;");
  await clickRowAction(sess, id, "Delete");
  await waitFor(async () => (await connectionFromApi(id)) === null, { message: "the connection to be deleted" });
  await openConnections(sess, browser, "mq");
  assert.ok(!(await idsInConnectionsList(sess)).includes(id), "the deleted row reappeared after a reload");
});

test("EXT25 Save integration stores the Testhub and app bases and a reload shows them", async (sess) => {
  await openConnections(sess, browser, "kafka");
  const original = await integration();
  try {
    const tag = uniqueName("h");
    await waitFor(async () => (await value(sess, "#conn-int-testhub")) === (original.testhubBase || ""), { message: "the current Testhub base" });
    await sess.exec("const set=(id,v)=>{const e=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);};set('conn-int-testhub',arguments[0]);set('conn-int-app',arguments[1]);", [`http://${tag}:8091`, `http://${tag}:8787`]);
    await sess.exec("document.getElementById('conn-int-status').textContent='';document.getElementById('conn-int-save').click();");
    await waitFor(async () => (await text(sess, "#conn-int-status")) === "Integration saved.", { message: "the saved notice" });
    await waitFor(async () => (await integration()).testhubBase === `http://${tag}:8091`, { message: "the API to hold the Testhub base" });
    assert.equal((await integration()).appBase, `http://${tag}:8787`);
    await openConnections(sess, browser, "kafka");
    await waitFor(async () => (await value(sess, "#conn-int-testhub")) === `http://${tag}:8091`, { message: "the reloaded Testhub base" });
    assert.equal(await value(sess, "#conn-int-app"), `http://${tag}:8787`);
  } finally {
    await apiJson("/api/v1/settings/integration", { method: "PATCH", body: JSON.stringify({ value: { testhubBase: original.testhubBase, appBase: original.appBase } }) });
  }
  assert.equal((await integration()).testhubBase, original.testhubBase);
});

test("EXT26 Send dummy message reaches a registered API route", async (sess) => {
  // IMP-CONN002: externalSystems.ts's 2026-11-06 peer-review pass registered /:id/send and wired
  // every family's own desk base (apps/api/src/modules/externalSystems.ts "PEER REVIEW" comments,
  // registerExternalSystems.ts line ~60); confirmed still registered and reachable today.
  await openConnections(sess, browser, "ftp");
  const res = await apiJson("/api/v1/external-systems/ext_ftp/send", { method: "POST" });
  assert.notEqual(res.status, 404, `POST /send answered ${res.status}`);
});

// The old defect these cases guard against: the page printed the server's raw 404 for an
// unregistered /send or /probe route ("Route POST:/api/v1/... not found", "Cannot POST ...").
// A plain-words outcome that happens to contain "not found" -- e.g. 'The Kafka gateway answered
// but the topic "sit.dummy" was not found.' -- is a valid visible result, not that defect.
const RAW_ROUTE_ERROR = /Route (?:GET|POST|PUT|DELETE)[: ]|Cannot (?:GET|POST|PUT|DELETE) \/|"error":\s*"Not Found"/i;

test("EXT27 after Send dummy message the row's result does not claim it fired when the call failed", async (sess) => {
  await openConnections(sess, browser, "ftp");
  await clickRowAction(sess, "ext_ftp", "Send dummy message");
  // The cell reads "Not checked" (or the last saved check) before the click and "Sending…" while the call runs.
  const shown = await waitFor(async () => { const t = await lastCheckCell(sess, "ext_ftp"); return t && !/^(Sending…|Not checked)$/.test(t) && /^(Dummy message sent|Send failed)/.test(t) ? t : null; }, { message: "a send result" });
  const res = await apiJson("/api/v1/external-systems/ext_ftp/send", { method: "POST" });
  const claimedSent = /sent/i.test(shown);
  assert.ok(!claimedSent || res.status < 400, `the row says the dummy was sent but the API answers ${res.status}: ${shown}`);
});

test("EXT28 Test connection uses the registered probe and does not overstate transport verification", async (sess) => {
  await openConnections(sess, browser, "ftp");
  const res = await apiJson("/api/v1/external-systems/ext_ftp/probe", { method: "POST" });
  assert.notEqual(res.status, 404, `POST /probe answered ${res.status}`);
  assert.equal(res.body.ok, false, "the Desk/configuration probe is not an end-to-end transport verification");
  assert.equal(res.body.transportVerified, false);
});

test("EXT29 Test connection on a row shows a visible Healthy or Unhealthy result, never a raw routing error", async (sess) => {
  await openConnections(sess, browser, "ftp");
  await clickRowAction(sess, "ext_ftp", "Test connection");
  const shown = await waitFor(async () => {
    const t = await lastCheckCell(sess, "ext_ftp");
    return t && !/^(Testing…|Not checked)$/.test(t) ? t : null;
  }, { message: "a test-connection result" });
  // Since KAN-2696 (2026-12-09) a check reads "Passed (<time>): ..." or "Failed (<time>): ...";
  // "Healthy"/"Unhealthy" is the older wording, still accepted.
  assert.match(shown, /^(Passed|Failed)\b|Healthy|Unhealthy|Test failed/);
  assert.doesNotMatch(shown, RAW_ROUTE_ERROR, `the row shows a raw routing error: ${shown}`);
});

test("EXT30 the Kafka screen has a Check broker connectivity card, separate from per-row Test connection/Send dummy", async (sess) => {
  await openConnections(sess, browser, "kafka");
  assert.ok(await visible(sess, "#conn-kafka-check-card"), "#conn-kafka-check-card must be visible on the Kafka screen");
  assert.equal(await value(sess, "#conn-kafka-check-topic"), "sandbench.out");
  for (const tech of ["mq", "ftp", "api"] as const) {
    await openConnections(sess, browser, tech);
    assert.ok(!(await visible(sess, "#conn-kafka-check-card")), `#conn-kafka-check-card must not be visible on the ${tech} screen`);
  }
});

test("EXT31 Check broker connectivity sends the typed topic and reports why nothing was produced without a broker", async (sess) => {
  // IMP-CONN002 fixed the old defect (the button ignored the typed Topic field and always used the
  // server default): this now proves the UI's result matches the API's answer for the SAME topic
  // the admin actually typed, which was not a meaningful check against the old, topic-ignoring page.
  await openConnections(sess, browser, "kafka");
  const topic = `sit.check.${uniqueName("")}`;
  await sess.exec("document.getElementById('conn-kafka-check-status').textContent='';document.getElementById('conn-kafka-check-topic').value=arguments[0];document.getElementById('conn-kafka-check-run').click();", [topic]);
  const shown = await waitFor(async () => (await text(sess, "#conn-kafka-check-status")) || null, { message: "the connectivity status" });
  const api = (await apiJson("/api/v1/external-systems/kafka/connectivity-check", { method: "POST", body: JSON.stringify({ topic }) })).body as { produced?: boolean; reason?: string };
  if (api.produced) assert.match(shown, /^Produced /);
  else assert.ok(shown.includes(api.reason || "Not produced"), `the card said "${shown}", API reason "${api.reason}"`);
});

test("EXT32 Send dummy message and Test connection on a Kafka row give a visible result, not a raw routing error", async (sess) => {
  // IMP-CONN002: the old defect (both called unregistered /send and /probe routes and printed the
  // raw 404) no longer applies -- see EXT26/EXT28. Exercised here on an actual Kafka row rather
  // than the old tab-level buttons hardcoded to ext_ftp, since probe/send are per-row now.
  await openConnections(sess, browser, "kafka");
  const name = `KDummy ${sysId()}`;
  await addConnection(sess, "kafka", { name, topic: "sit.dummy" });
  const id = (await findByName(name))!.id;
  await clickRowAction(sess, id, "Send dummy message");
  const dummy = await waitFor(async () => { const t = await lastCheckCell(sess, id); return t && !/^(Sending…|Not checked)$/.test(t) ? t : null; }, { message: "the dummy result" });
  assert.doesNotMatch(dummy, RAW_ROUTE_ERROR, `the Kafka row shows a raw routing error: ${dummy}`);
  await clickRowAction(sess, id, "Test connection");
  const probe = await waitFor(async () => { const t = await lastCheckCell(sess, id); return t && !/^(Testing…|Not checked)$/.test(t) && !/^(Dummy message sent|Send failed)/.test(t) ? t : null; }, { message: "the probe result" });
  assert.doesNotMatch(probe, RAW_ROUTE_ERROR, `the Kafka row shows a raw routing error: ${probe}`);
});

test("EXT33 a connections dashboard shows every connection with its channel and health", { todo: "IMP-CONN002 scope gap: external-systems.html's 'connected external systems status' dashboard was not carried over to connections.html -- product decision needed, not a code defect in this rewrite" }, async (sess) => {
  await openConnections(sess, browser, "kafka");
  assert.ok(await visible(sess, "#dashboard-rows"), "no equivalent of the old dashboard exists on the Connections screen");
});

test("EXT34 a Received-from-Testhub box holds a JSON list of inbound events", { todo: "IMP-CONN002 scope gap: external-systems.html's inbound-events box was not carried over to connections.html -- product decision needed, not a code defect in this rewrite" }, async (sess) => {
  await openConnections(sess, browser, "kafka");
  assert.ok(await visible(sess, "#inbound"), "no equivalent of the old inbound-events box exists on the Connections screen");
});

async function assertFamilyDeskProbe(id: string, family: string, expectedTargets: string[]) {
  const result = (await apiJson(`/api/v1/external-systems/${encodeURIComponent(id)}/probe`, { method: "POST" })).body as {
    family: string;
    ok: boolean;
    deskConfigured: boolean;
    deskOk: boolean;
    transportVerified: boolean;
    results: Array<{ name: string; ok: boolean }>;
  };
  assert.equal(result.family, family);
  assert.equal(result.deskConfigured, true, `${family} desk must be configured`);
  assert.equal(result.deskOk, true, `${family} desk must be healthy`);
  assert.equal(result.ok, false, `${family} probe must not claim end-to-end transport verification`);
  assert.equal(result.transportVerified, false);
  for (const target of expectedTargets) {
    assert.ok(result.results.some((row) => row.name === target && row.ok), `${target} must be healthy`);
  }
}

test("EXT35 Kafka connection test requires both Kafka desk health checks", async () => {
  await assertFamilyDeskProbe("ext_fraud", "kafka", ["kafka-desk", "kafka-desk-status"]);
});

test("EXT36 MQ connection test reaches the MQ desk", async () => {
  await assertFamilyDeskProbe("ext_core", "mq", ["mq-desk"]);
});

test("EXT37 FTP connection test reaches the FTP desk", async () => {
  await assertFamilyDeskProbe("ext_ftp", "ftp", ["ftp-desk"]);
});

test("EXT38 API connection test reaches the API desk", async () => {
  await assertFamilyDeskProbe("ext_registry", "api", ["api-desk"]);
});
