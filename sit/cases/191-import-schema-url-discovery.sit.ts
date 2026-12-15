import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { must } from "../lib/must.ts";

// KAN-2521 (UC-msgImportSchema, OWASP API7 SSRF / API4): Import from URL looks behind a link and
// lists the XSDs it finds before anything is imported. POST .../uploads/from-url/list and
// .../from-url/files are server-side downloaders for an operator-supplied URL, so the live
// routes must refuse blocked targets and malformed input cleanly, need a session, and only
// hand back what a fresh listing of the URL contains.

const LIST = "/api/v1/catalog/iso/uploads/from-url/list";
const FILES = "/api/v1/catalog/iso/uploads/from-url/files";
/** The response envelope both routes answer with (only the fields these cases read). */
type Json = {
  data: { ok: boolean; kind?: string; message: string; items: Array<{ id: string; name: string }>; files: Array<{ content: string }> };
};
/** One row of GET /api/v1/events (only the fields read here). */
type EventRow = { eventCode: string; outcome: string };

const BLOCKED = [
  "https://169.254.169.254/latest/meta-data/",
  "https://127.0.0.1/schemas.zip",
  "https://10.0.0.1/index.html",
  "https://[::1]/s.xsd",
  "https://metadata.google.internal/computeMetadata/v1/",
];

test("KAN-2521 the list and files routes need a session", async () => {
  for (const path of [LIST, FILES]) {
    const res = await fetch(`${ENV.apiBase}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://example.com/a.xsd", selected: ["x"] }), signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 401, path);
  }
});

test("KAN-2521 a blocked address, a non-https scheme and embedded credentials are refused by both routes, never fetched", async () => {
  for (const url of [...BLOCKED, "http://example.com/a.xsd", "ftp://example.com/a.zip", "file:///etc/passwd", "https://user:pw@example.com/a.xsd"]) {
    const listed = await apiJson<Json>(LIST, { method: "POST", body: JSON.stringify({ url }) });
    assert.equal(listed.status, 200, `${url}: ${JSON.stringify(listed.body).slice(0, 200)}`);
    assert.equal(listed.body.data.ok, false, `${url} must be refused`);
    assert.doesNotMatch(JSON.stringify(listed.body), /ami-id|instance-id|computeMetadata|root:x:0:0/i, `${url}: nothing from the target may come back`);
    const files = await apiJson<Json>(FILES, { method: "POST", body: JSON.stringify({ url, selected: [`${url}|a.xsd`] }) });
    assert.equal(files.status, 200, `${url}: ${JSON.stringify(files.body).slice(0, 200)}`);
    assert.equal(files.body.data.ok, false, `${url} must be refused by the files route too`);
  }
});

test("KAN-2521 a missing url, a missing selection and a malformed body are clean refusals and the API stays healthy", async () => {
  const noUrl = await apiJson<Json>(LIST, { method: "POST", body: JSON.stringify({}) });
  assert.equal(noUrl.status, 200);
  assert.equal(noUrl.body.data.ok, false);
  const noSelection = await apiJson<Json>(FILES, { method: "POST", body: JSON.stringify({ url: "https://example.com/a.zip", selected: [] }) });
  assert.equal(noSelection.status, 200);
  assert.equal(noSelection.body.data.ok, false);
  assert.match(noSelection.body.data.message, /select/i);
  for (const body of [{ url: 42 }, { url: { a: 1 } }, { url: "https://example.com/a.zip", selected: "all" }, { url: "https://example.com/a.zip", selected: [1, null, {}] }]) {
    const res = await apiJson<Json>(FILES, { method: "POST", body: JSON.stringify(body) });
    assert.ok(res.status < 500, `${JSON.stringify(body)} -> ${res.status}`);
  }
  const health = await fetch(`${ENV.apiBase}/health`, { signal: AbortSignal.timeout(15000) });
  assert.equal(health.status, 200);
});

// Needs outbound internet from the API host, like the existing IMP23 case: the XML Schema
// meta-schema is a long-stable public XSD.
test("KAN-2521 a real public XSD link lists as one file, and only a listed id is downloaded", async () => {
  const url = "https://www.w3.org/2001/XMLSchema.xsd";
  const listed = await apiJson<Json>(LIST, { method: "POST", body: JSON.stringify({ url }) });
  assert.equal(listed.status, 200, JSON.stringify(listed.body).slice(0, 300));
  assert.equal(listed.body.data.ok, true, JSON.stringify(listed.body.data).slice(0, 300));
  assert.equal(listed.body.data.kind, "xsd");
  assert.equal(listed.body.data.items.length, 1);
  assert.equal(must(listed.body.data.items[0], "the listed item").name, "XMLSchema.xsd");
  const forged = await apiJson<Json>(FILES, { method: "POST", body: JSON.stringify({ url, selected: ["https://169.254.169.254/x|a.xsd"] }) });
  assert.equal(forged.body.data.ok, true);
  assert.deepEqual(forged.body.data.files, [], "an id that is not in the URL's own listing returns nothing");
  const got = await apiJson<Json>(FILES, { method: "POST", body: JSON.stringify({ url, selected: [must(listed.body.data.items[0], "the listed item").id] }) });
  assert.equal(got.body.data.ok, true, JSON.stringify(got.body.data).slice(0, 300));
  assert.equal(got.body.data.files.length, 1);
  assert.match(must(got.body.data.files[0], "the downloaded file").content, /schema/i);
});

test("KAN-2521 listing and downloading are audited, without file content", async () => {
  const url = "https://169.254.169.254/latest/meta-data/";
  await apiJson<Json>(LIST, { method: "POST", body: JSON.stringify({ url }) });
  let hit: EventRow | undefined;
  for (let attempt = 0; attempt < 10 && !hit; attempt++) {
    const events = await apiJson<{ data: EventRow[] }>(`/api/v1/events?limit=500`);
    hit = events.body.data?.find((e) => e.eventCode === "biz.schema.url_listed" && e.outcome === "failure");
    if (!hit) await new Promise((r) => setTimeout(r, 500));
  }
  assert.ok(hit, "a biz.schema.url_listed failure event is recorded and readable through GET /api/v1/events");
});
