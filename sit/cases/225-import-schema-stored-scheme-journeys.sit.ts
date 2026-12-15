import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiFetch, apiJson, correlationId } from "../lib/client.ts";

// KAN-2592, KAN-2593 and KAN-2591 (IMP-BUC137), found by live end-to-end testing on 2026-12-07 and fixed together. Three
// journeys on the Import schema API, each as an operator would walk it:
//   1. A truncated XSD (cut off part way through a tag) is refused by Validate and by Confirm upload -- never reported
//      "Well-formed", never stored.
//   2. A scheme that was just stored answers its own link, its tree and its file download on the first request, with no
//      list read first.
//   3. A message run from that stored scheme, by its code, generates and is accepted -- not "Message type not found".
// Every scheme uses its own unique root name, so the case collides with nothing and leaves nothing behind (the stored
// scheme is deleted at the end).

const storedJobIds: string[] = [];

after(async () => {
  for (const id of storedJobIds) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`, { method: "DELETE" });
});

function xsdFor(root: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n  <xs:element name="${root}">\n    <xs:complexType>\n      <xs:sequence>\n        <xs:element name="requestId" type="xs:string"/>\n        <xs:element name="sellerId" type="xs:string"/>\n        <xs:element name="deviceId" type="xs:string" minOccurs="0"/>\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n`;
}

test("ISS-1 a truncated XSD is refused by Validate and by Confirm upload, and nothing is stored (KAN-2592)", async () => {
  const root = correlationId("SitIssTrunc");
  const whole = xsdFor(root);
  const truncated = whole.slice(0, whole.length - 60); // ends inside the sequence, before any closing tag

  const validated = await apiJson<{ data: { ok: boolean; message: string } }>("/api/v1/catalog/iso/validate-markdown", {
    method: "POST",
    body: JSON.stringify({ schemas: [{ fileName: `${root}.xsd`, content: truncated }], format: "xsd" }),
  });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  assert.equal(validated.body.data.ok, false, "Validate must not accept a truncated XSD");
  assert.doesNotMatch(validated.body.data.message, /Well-formed/, "and must not call it well-formed");

  const confirmed = await apiJson<{ error?: { code?: string; message?: string } }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ xsdFileName: `${root}.xsd`, xsdContent: truncated, name: root, format: "xsd", confirm: true }),
  });
  assert.equal(confirmed.status, 422, `Confirm upload must refuse it: ${JSON.stringify(confirmed.body)}`);
  assert.equal(confirmed.body.error?.code, "schema_invalid");

  const listed = await apiJson<{ data: Array<{ code: string }> }>(`/api/v1/catalog/iso/uploads?code=${encodeURIComponent(root)}`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data.filter((row) => row.code === root).length, 0, "the refused file must not be stored");

  // The same file, whole, is accepted by Validate: the refusal is about the truncation, not about the schema.
  const ok = await apiJson<{ data: { ok: boolean; message: string } }>("/api/v1/catalog/iso/validate-markdown", {
    method: "POST",
    body: JSON.stringify({ schemas: [{ fileName: `${root}.xsd`, content: whole }], format: "xsd" }),
  });
  assert.equal(ok.body.data.ok, true, JSON.stringify(ok.body));
  assert.match(ok.body.data.message, /^Well-formed XSD schema/);
});

test("ISS-2 / ISS-3 a stored scheme answers its own link, tree and file download at once, and a message run from it generates (KAN-2593, KAN-2591)", async () => {
  const root = correlationId("SitIssStored");
  const whole = xsdFor(root);

  const upload = await apiJson<{ job_id?: string; code?: string; fieldCount?: number }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ xsdFileName: `${root}.xsd`, xsdContent: whole, name: root, format: "xsd", confirm: true }),
  });
  assert.ok([200, 202].includes(upload.status), `upload: ${upload.status} ${JSON.stringify(upload.body)}`);
  const id = String(upload.body.job_id);
  const code = String(upload.body.code);
  assert.ok(id && id !== "undefined", "the upload names its job");
  storedJobIds.push(id);
  assert.equal(upload.body.fieldCount, 3);

  // KAN-2593: no list read in between -- the first thing asked of the new scheme is its own link.
  const own = await apiJson<{ id: string; code: string; status: string }>(`/api/v1/catalog/iso/uploads/${encodeURIComponent(id)}`);
  assert.equal(own.status, 200, `GET its own link: ${JSON.stringify(own.body)}`);
  assert.equal(own.body.code, code);
  const tree = await apiJson<{ nodes: number }>(`/api/v1/catalog/iso/uploads/${encodeURIComponent(id)}/tree`);
  assert.equal(tree.status, 200, `GET its tree: ${JSON.stringify(tree.body)}`);
  const download = await apiFetch(`/api/v1/catalog/iso/uploads/${encodeURIComponent(id)}/files/xsd`);
  assert.equal(download.status, 200, "GET its file download");
  assert.equal(await download.text(), whole, "the download is the file that was uploaded");
  const missing = await apiJson(`/api/v1/catalog/iso/uploads/imp_does_not_exist_${Date.now()}`);
  assert.equal(missing.status, 404, "an id that is not stored is still 404");

  // KAN-2591: send a message from the stored scheme, by its code.
  const run = await apiJson<{ accepted: boolean; runId: string; generated: number; error?: { message?: string } }>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({ messageTypeCode: code, count: 2, channel: "api" }),
  });
  assert.equal(run.status, 202, `run from the stored scheme: ${run.status} ${JSON.stringify(run.body)}`);
  assert.doesNotMatch(JSON.stringify(run.body), /Message type not found/);
  assert.equal(run.body.generated, 2, "two messages are generated from the stored scheme's fields");
});
