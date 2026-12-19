import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

// KAN-2631, KAN-2626 and KAN-2634, found by live end-to-end testing of Import schema on 2026-12-07. Three journeys on the
// Import schema API, each as an operator (or an attacker) would walk it:
//   DUP  Uploading the same scheme twice is refused with 409 duplicate_schema, the message names the stored copy (code,
//        name, version, id), and only one scheme is stored.
//   DEL  Deleting a scheme that a message definition was made from is refused with 409 scheme_in_use listing the
//        definition; the scheme is still there; once the definition is gone the same delete succeeds.
//   HOS  Hostile scheme files -- an external entity (XXE), an entity-expansion bomb, absurdly deep nesting, and files far
//        over the size limit -- are refused with a reason, nothing is stored, and the service keeps answering.
// Every scheme uses its own unique root name; everything created is deleted at the end. The large payloads are built in
// memory here and never written to disk.

const storedJobIds: string[] = [];
const definitionIds: string[] = [];

after(async () => {
  for (const id of definitionIds) await apiJson(`/api/v1/definitions/${encodeURIComponent(id)}`, { method: "DELETE" });
  for (const id of storedJobIds) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`, { method: "DELETE" });
});

const NS = `xmlns:xs="http://www.w3.org/2001/XMLSchema"`;

function xsdFor(root: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema ${NS}>\n  <xs:element name="${root}">\n    <xs:complexType>\n      <xs:sequence>\n        <xs:element name="requestId" type="xs:string"/>\n        <xs:element name="sellerId" type="xs:string"/>\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n`;
}

async function upload(root: string, content: string) {
  return apiJson<{ job_id?: string; code?: string; error?: { code?: string; message?: string }; duplicates?: Array<{ existingJobId?: string; existingScheme?: string; existingVersion?: number }> }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ xsdFileName: `${root}.xsd`, xsdContent: content, name: root, format: "xsd", confirm: true }),
  });
}

async function storedCount(root: string): Promise<number> {
  const listed = await apiJson<{ data: Array<{ code: string }> }>(`/api/v1/catalog/iso/uploads?code=${encodeURIComponent(root)}`);
  assert.equal(listed.status, 200);
  return listed.body.data.filter((row) => row.code === root).length;
}

test("DUP the same scheme uploaded twice is refused with 409 naming the stored copy, and stored once (KAN-2631)", async () => {
  const root = correlationId("SitDupScheme");
  const content = xsdFor(root);
  const first = await upload(root, content);
  assert.equal(first.status, 202, `first upload: ${JSON.stringify(first.body)}`);
  const id = String(first.body.job_id);
  storedJobIds.push(id);

  const second = await upload(root, content);
  assert.equal(second.status, 409, `second upload must be a duplicate: ${JSON.stringify(second.body)}`);
  assert.equal(second.body.error?.code, "duplicate_schema");
  const message = String(second.body.error?.message);
  assert.match(message, new RegExp(`already stored as ${root}`), "names the stored scheme by code");
  assert.ok(message.includes(id), `names the stored copy's id: ${message}`);
  assert.match(message, /version 1/, "names the stored copy's version");
  assert.equal(second.body.duplicates?.[0]?.existingJobId, id);
  assert.equal(await storedCount(root), 1, "no second row");
});

test("DEL a scheme with a definition made from it cannot be deleted; with the definition gone it can (KAN-2626)", async () => {
  const root = correlationId("SitDelScheme");
  const stored = await upload(root, xsdFor(root));
  assert.equal(stored.status, 202, JSON.stringify(stored.body));
  const schemeId = String(stored.body.job_id);
  storedJobIds.push(schemeId);

  const definitionName = `SIT def of ${root}`;
  const definition = await apiJson<{ id: string }>("/api/v1/definitions", {
    method: "POST",
    body: JSON.stringify({
      name: definitionName, msgTypeCode: `SIT.DEL.${root}`, version: "1", status: "draft", schemaId: schemeId,
      fields: [{ id: "requestId", name: "Request Id", path: `/${root}/requestId`, type: "text", mandatory: true }],
    }),
  });
  assert.equal(definition.status, 201, JSON.stringify(definition.body));
  definitionIds.push(definition.body.id);

  const refused = await apiJson<{ error?: { code?: string; message?: string }; dependents?: Array<{ kind: string; name: string; id: string }>; total?: number }>(
    `/api/v1/catalog/designer-types/${encodeURIComponent(schemeId)}`,
    { method: "DELETE" }
  );
  assert.equal(refused.status, 409, `delete must be refused: ${JSON.stringify(refused.body)}`);
  assert.equal(refused.body.error?.code, "scheme_in_use");
  assert.ok(refused.body.dependents?.some((row) => row.kind === "message definition" && row.name === definitionName), `lists the definition: ${JSON.stringify(refused.body.dependents)}`);
  assert.ok((refused.body.dependents?.length ?? 0) <= 20, "at most 20 are listed");
  assert.match(String(refused.body.error?.message), new RegExp(definitionName));

  const still = await apiJson(`/api/v1/catalog/iso/uploads/${encodeURIComponent(schemeId)}`);
  assert.equal(still.status, 200, "the scheme is still stored");

  const removed = await apiJson(`/api/v1/definitions/${encodeURIComponent(definition.body.id)}`, { method: "DELETE" });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const deleted = await apiJson<{ data?: { deleted?: boolean } }>(`/api/v1/catalog/designer-types/${encodeURIComponent(schemeId)}`, { method: "DELETE" });
  assert.equal(deleted.status, 200, `with nothing using it the scheme deletes: ${JSON.stringify(deleted.body)}`);
  assert.equal(deleted.body.data?.deleted, true);
});

test("HOS an external entity, an entity-expansion bomb and absurd nesting are refused with a reason and nothing is stored (KAN-2634)", async () => {
  const root = correlationId("SitHostile");
  let entities = `<!ENTITY lol0 "lol">`;
  for (let i = 1; i <= 9; i++) entities += `<!ENTITY lol${i} "${`&lol${i - 1};`.repeat(10)}">`;
  const hostile: Array<[string, string, RegExp]> = [
    ["xxe", `<?xml version="1.0"?><!DOCTYPE s [<!ENTITY x SYSTEM "file:///etc/passwd">]><xs:schema ${NS}><xs:element name="${root}" type="xs:string"><xs:annotation><xs:documentation>&x;</xs:documentation></xs:annotation></xs:element></xs:schema>`, /DOCTYPE or ENTITY/],
    ["bomb", `<?xml version="1.0"?><!DOCTYPE b [${entities}]><xs:schema ${NS}><xs:element name="${root}" type="xs:string"><xs:annotation><xs:documentation>&lol9;</xs:documentation></xs:annotation></xs:element></xs:schema>`, /DOCTYPE or ENTITY/],
    ["deep", `<?xml version="1.0"?><xs:schema ${NS}>` + `<xs:element name="${root}"><xs:complexType><xs:sequence>`.repeat(5000) + `</xs:sequence></xs:complexType></xs:element>`.repeat(5000) + `</xs:schema>`, /nested more than 100 levels/],
  ];
  for (const [label, content, reason] of hostile) {
    const started = Date.now();
    const validated = await apiJson<{ data: { ok: boolean; message: string } }>("/api/v1/catalog/iso/validate-markdown", {
      method: "POST",
      body: JSON.stringify({ schemas: [{ fileName: `${root}.xsd`, content }], format: "xsd" }),
    });
    assert.equal(validated.status, 200, `${label} validate: ${JSON.stringify(validated.body).slice(0, 300)}`);
    assert.equal(validated.body.data.ok, false, `${label}: Validate must refuse it`);
    assert.match(validated.body.data.message, reason, label);
    assert.doesNotMatch(validated.body.data.message, /call stack|Maximum/i, label);

    const confirmed = await upload(root, content);
    assert.equal(confirmed.status, 422, `${label} confirm: ${JSON.stringify(confirmed.body).slice(0, 300)}`);
    assert.equal(confirmed.body.error?.code, "schema_invalid", label);
    assert.ok(Date.now() - started < 15_000, `${label} was refused quickly`);
  }
  assert.equal(await storedCount(root), 0, "nothing hostile was stored");

  const health = await apiJson("/health");
  assert.equal(health.status, 200, "the service still answers");
  const good = await upload(root, xsdFor(root));
  assert.equal(good.status, 202, `a good file is still accepted afterwards: ${JSON.stringify(good.body)}`);
  storedJobIds.push(String(good.body.job_id));
});

test("HOS files over the size limit are refused with 413 before parsing, up to 40 MB, and the service keeps answering (KAN-2634)", async () => {
  const root = correlationId("SitHuge");
  const padded = (bytes: number) => `<?xml version="1.0"?><xs:schema ${NS}><xs:annotation><xs:documentation>${"x".repeat(bytes)}</xs:documentation></xs:annotation><xs:element name="${root}" type="xs:string"/></xs:schema>`;

  // Over the configured limit (default 1 MB) but under the request limit: the schema size answer.
  const over = await upload(root, padded(3 * 1024 * 1024));
  assert.equal(over.status, 413, JSON.stringify(over.body).slice(0, 300));
  assert.equal(over.body.error?.code, "schema_too_large");
  assert.match(String(over.body.error?.message), /over the configured .* limit/);

  // Far over the request body limit: refused by the server before any handler runs.
  const huge = await apiJson<{ error?: { code?: string } }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ xsdFileName: `${root}.xsd`, xsdContent: padded(40 * 1024 * 1024), name: root, format: "xsd", confirm: true }),
  });
  assert.equal(huge.status, 413, JSON.stringify(huge.body).slice(0, 300));
  assert.ok(["payload_too_large", "schema_too_large"].includes(String(huge.body.error?.code)), `413 code: ${JSON.stringify(huge.body).slice(0, 200)}`);

  assert.equal(await storedCount(root), 0, "nothing was stored");
  const health = await apiJson("/health");
  assert.equal(health.status, 200, "the service still answers after a 40 MB upload");
});
