import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken } from "../lib/pentest/provision.ts";
import { raw } from "../lib/pentest/http.ts";

// System test (IMP-PLAT001 Phase 2): History / Notes / Versions end to end against the
// deployed stack for the three asset types this phase wires onto the shared
// assetActivity.ts module -- message-definitions, field-rules and message-types. Each
// flow: create (becomes History's first entry, and -- auditedCreate's after_state --
// Versions' first entry too), add a note (shows up in History), a real Save (a new
// Versions entry with real before/after content), then cleans itself up (delete).
//
// message-definitions' flow also proves the judgement call tests/message-definition-
// activity-audit.test.ts makes with a mocked pool: PUT /:id/working (the Message
// Designer's actual debounced autosave) must NOT add a new Versions entry, while PUT /:id
// (the real Save) must.

const tag = `sit101_${Date.now()}`;

test("message-definitions: create, note, a real Save versions it, autosave (/working) does not", async () => {
  const token = await adminToken();
  // A draft: the Message Designer's autosave writes a draft's work in place, but keeps an
  // active definition's published version untouched and puts the work beside it as its
  // working copy (messageDefinitions.ts saveWorkingCopy), where it can not be a Save's "before".
  const created = await asToken(token, "POST", "/api/v1/definitions", { name: `SIT PLAT001 definition ${tag}`, status: "draft" });
  assert.equal(created.status, 201, created.text.slice(0, 300));
  const def = created.json as { id: string; etag: string };
  try {
    const history1 = await asToken(token, "GET", `/api/v1/definitions/${def.id}/history`);
    assert.equal(history1.status, 200);
    const entries1 = (history1.json as { data: Array<{ action: string }> }).data;
    assert.ok(entries1.some((e) => e.action === "definition.created"), "creation must be its own History entry");

    const versions1 = await asToken(token, "GET", `/api/v1/definitions/${def.id}/versions`);
    const countAfterCreate = (versions1.json as { data: unknown[] }).data.length;
    assert.ok(countAfterCreate >= 1, "a brand-new definition's own creation is already a version");

    const note = await asToken(token, "POST", `/api/v1/definitions/${def.id}/notes`, { text: `SIT note ${tag}` });
    assert.equal(note.status, 200, note.text.slice(0, 300));
    const history2 = await asToken(token, "GET", `/api/v1/definitions/${def.id}/history`);
    const entries2 = (history2.json as { data: Array<{ action: string; detail?: { text?: string } }> }).data;
    assert.ok(entries2.some((e) => e.action === "note.added" && e.detail?.text === `SIT note ${tag}`), "the note must appear in History");

    // The autosave path the live Message Designer actually calls on every debounced change
    // -- must not add a new version.
    const working = await raw({ method: "PUT", path: `/api/v1/definitions/${def.id}/working`, token, headers: { "if-match": def.etag }, body: JSON.stringify({ name: `SIT PLAT001 definition ${tag} (typed, not saved)` }) });
    assert.equal(working.status, 200, working.text.slice(0, 300));
    const workingEtag = (working.json as { etag: string }).etag;
    const versions2 = await asToken(token, "GET", `/api/v1/definitions/${def.id}/versions`);
    assert.equal((versions2.json as { data: unknown[] }).data.length, countAfterCreate, "PUT :id/working (autosave) must not add a Versions entry");

    // The real Save -- must add exactly one new version, with real before/after content.
    const saved = await raw({ method: "PUT", path: `/api/v1/definitions/${def.id}`, token, headers: { "if-match": workingEtag }, body: JSON.stringify({ name: `SIT PLAT001 definition ${tag} (saved)` }) });
    assert.equal(saved.status, 200, saved.text.slice(0, 300));
    const versions3 = await asToken(token, "GET", `/api/v1/definitions/${def.id}/versions`);
    const rows3 = (versions3.json as { data: Array<{ action: string; before: { name?: string }; after: { name?: string } }> }).data;
    assert.equal(rows3.length, countAfterCreate + 1, "PUT :id (a real Save) must add exactly one Versions entry");
    const last = rows3[rows3.length - 1]!;
    assert.equal(last.action, "definition.updated");
    assert.equal(last.before.name, `SIT PLAT001 definition ${tag} (typed, not saved)`);
    assert.equal(last.after.name, `SIT PLAT001 definition ${tag} (saved)`);
  } finally {
    await asToken(token, "DELETE", `/api/v1/definitions/${def.id}`);
  }
});

test("field-rules: create, note, update versions it", async () => {
  const token = await adminToken();
  const created = await asToken(token, "POST", "/api/v1/field-rules", { name: `SIT PLAT001 field rule ${tag}`, fieldType: "amount", constraintKind: "fixed", constraint: { value: "100.00" } });
  assert.equal(created.status, 200, created.text.slice(0, 300));
  const rule = (created.json as { id: string; etag: string });
  let latestEtag = rule.etag;
  try {
    const history = await asToken(token, "GET", `/api/v1/field-rules/${rule.id}/history`);
    assert.equal(history.status, 200);
    assert.ok((history.json as { data: Array<{ action: string }> }).data.some((e) => e.action === "field-rule.create"));

    const note = await asToken(token, "POST", `/api/v1/field-rules/${rule.id}/notes`, { text: `SIT note ${tag}` });
    assert.equal(note.status, 200, note.text.slice(0, 300));

    const updated = await raw({ method: "PUT", path: `/api/v1/field-rules/${rule.id}`, token, headers: { "if-match": rule.etag }, body: JSON.stringify({ name: `SIT PLAT001 field rule ${tag} v2`, fieldType: "amount", constraintKind: "fixed", constraint: { value: "200.00" } }) });
    assert.equal(updated.status, 200, updated.text.slice(0, 300));
    latestEtag = (updated.json as { etag: string }).etag;

    const versions = await asToken(token, "GET", `/api/v1/field-rules/${rule.id}/versions`);
    const rows = (versions.json as { data: Array<{ action: string; after: { name?: string } }> }).data;
    assert.ok(rows.some((r) => r.action === "field-rule.update" && r.after.name === `SIT PLAT001 field rule ${tag} v2`));
  } finally {
    await raw({ method: "DELETE", path: `/api/v1/field-rules/${rule.id}`, token, headers: { "if-match": latestEtag } }).catch(() => {});
  }
});

test("message-types: create, note, update versions it, keyed by the type's own id (not its code)", async () => {
  const token = await adminToken();
  const code = `sit.plat001.${tag}`;
  const created = await asToken(token, "POST", "/api/v1/message-types", { code, name: `SIT PLAT001 type ${tag}`, fields: [{ id: "amount", type: "text" }] });
  assert.equal(created.status, 200, created.text.slice(0, 300));
  const type = created.json as { id: string; etag: string };
  try {
    const history = await asToken(token, "GET", `/api/v1/message-types/${type.id}/history`);
    assert.equal(history.status, 200, history.text.slice(0, 300));
    assert.ok((history.json as { data: Array<{ action: string }> }).data.some((e) => e.action === "message-type.create"));

    const note = await asToken(token, "POST", `/api/v1/message-types/${type.id}/notes`, { text: `SIT note ${tag}` });
    assert.equal(note.status, 200, note.text.slice(0, 300));

    // The existing update route is keyed by :code, not :id -- the assetActivity routes
    // this test exercises above/below are keyed by :id (see liveOps.ts's wiring comment).
    const updated = await raw({ method: "PUT", path: `/api/v1/message-types/${code}`, token, headers: { "if-match": type.etag }, body: JSON.stringify({ name: `SIT PLAT001 type ${tag} v2` }) });
    assert.equal(updated.status, 200, updated.text.slice(0, 300));

    const versions = await asToken(token, "GET", `/api/v1/message-types/${type.id}/versions`);
    const rows = (versions.json as { data: Array<{ action: string; after: { name?: string } }> }).data;
    assert.ok(rows.some((r) => r.action === "message-type.update" && r.after.name === `SIT PLAT001 type ${tag} v2`));
  } finally {
    await asToken(token, "DELETE", `/api/v1/message-types/${code}`);
  }
});
