// Data Responder stub: change History with diffs, Versions with restore, Notes (Story KAN-2409,
// KAN-2419), proved through the deployed API and GUI as an administrator. Unit-level proof:
// tests/asset-activity-diff.test.ts, tests/data-responder-activity.test.ts,
// tests/asset-activity-panel-ui.test.ts; stubbed-API browser proof: tests/gui/data-responder-activity.spec.ts.
// Shape follows 101-selenium-data-feeder-activity-tabs.sit.ts (the same shared panel).
import { must } from "../lib/must.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { count, pageText, saveShot, sharedBrowser, waitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const stubs = createStubCleanup();
after(() => stubs.run());

type Stub = { id: string; etag: string; name: string; topic: string };

async function makeStub(topic: string): Promise<Stub> {
  const made = await apiJson<Stub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: stubs.name("SIT-DR-activity"), topic }) });
  assert.equal(made.status, 201);
  return made.body;
}

test("stub History records an edit with its field changes and the person's name; the Versions list restores it", async () => {
  const stub = await makeStub("activity.original");
  const edited = await apiJson<Stub>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}`, {
    method: "PUT", headers: { "if-match": stub.etag }, body: JSON.stringify({ name: stub.name, topic: "activity.changed" }),
  });
  assert.equal(edited.status, 200);

  const history = await apiJson<{ data: Array<{ action: string; actorUserId: string | null; actorName?: string; changes?: Array<{ field: string; before: unknown; after: unknown }> }> }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/history`);
  assert.equal(history.status, 200);
  const update = history.body.data.find((e) => e.action === "data_responder_stub.updated");
  assert.ok(update, "the edit is in History");
  assert.deepEqual(update?.changes, [{ field: "topic", before: "activity.original", after: "activity.changed" }]);
  assert.ok(update?.actorName, "the actor is resolved to a name");
  assert.ok(history.body.data.some((e) => e.action === "data_responder_stub.created"), "the create is in History");

  const versions = await apiJson<{ data: Array<{ id: string; action: string; after: Record<string, unknown> | null }>; meta: { supportsRestore: boolean } }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/versions`);
  assert.equal(versions.body.meta.supportsRestore, true);
  const created = versions.body.data.find((v) => v.action === "data_responder_stub.created");
  assert.ok(created, "the create is a version");

  const restored = await apiJson<{ data: { topic: string } }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/versions/${encodeURIComponent(created.id)}/restore`, { method: "POST", body: "{}" });
  assert.equal(restored.status, 200);
  const now = await apiJson<Stub>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}`);
  assert.equal(now.body.topic, "activity.original", "Restore put the old topic back");
  const after = await apiJson<{ data: Array<{ action: string }> }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/history`);
  assert.equal(after.body.data.filter((e) => e.action === "data_responder_stub.updated").length, 2, "the restore is itself an audited edit");
});

test("a stub that is archived can no longer be restored (409), and its History still reads", async () => {
  const stub = await makeStub("activity.archived");
  await apiJson(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/archive`, { method: "POST", headers: { "if-match": stub.etag }, body: "{}" });
  const versions = await apiJson<{ data: Array<{ id: string; action: string }> }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/versions`);
  const created = versions.body.data.find((v) => v.action === "data_responder_stub.created");
  const res = await apiJson(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/versions/${encodeURIComponent(must(created, "created").id)}/restore`, { method: "POST", body: "{}" });
  assert.equal(res.status, 409);
  const history = await apiJson<{ data: unknown[] }>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}/history`);
  assert.equal(history.status, 200);
  assert.ok(history.body.data.length >= 2);
});

test("stub detail page, History & notes tab: the edit shows with its diff, a note can be added, and Restore works from the Versions tab", async (t) => {
  if (!(await browser.available("data-responder-activity"))) { t.skip(browser.reason); return; }
  const stub = await makeStub("activity.gui.original");
  await apiJson(`/api/v1/data-responders/${encodeURIComponent(stub.id)}`, { method: "PUT", headers: { "if-match": stub.etag }, body: JSON.stringify({ name: stub.name, topic: "activity.gui.changed" }) });
  const sess = await browser.open(`/data-responder-detail.html?id=${encodeURIComponent(stub.id)}&tab=activity`);
  try {
    await waitFor(async () => (await count(sess, "#dr-activity .sbe-aa-tabs")) === 1, { message: "the History / Versions / Notes panel" });
    await waitFor(async () => /Stub edited/.test(await pageText(sess)), { message: "the edit in History, in words" });
    const text = await pageText(sess);
    assert.ok(/activity\.gui\.original/.test(text) && /activity\.gui\.changed/.test(text), "the before and after values are shown");
    assert.ok(!/\buser_demo_admin\b/.test(text), "the person is shown by name, not by user id");

    // Notes: add one through the real form.
    await sess.exec("[...document.querySelectorAll('#dr-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='notes').click();");
    const noteText = `SIT stub note ${Date.now().toString(36)}`;
    await waitFor(async () => (await count(sess, "#dr-activity [data-role='note-text']")) === 1, { message: "the Add-note form" });
    await sess.exec("document.querySelector(\"#dr-activity [data-role='note-text']\").value=arguments[0];", [noteText]);
    await sess.exec("document.querySelector(\"#dr-activity [data-role='note-add']\").click();");
    await waitFor(async () => (await pageText(sess)).includes(noteText), { message: "the note to appear" });

    // Versions: Restore the first version (the create).
    await sess.exec("[...document.querySelectorAll('#dr-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='versions').click();");
    await waitFor(async () => (await count(sess, "#dr-activity .sbe-aa-version")) > 0, { message: "at least one version" });
    await sess.exec("window.confirm=()=>true;const rows=[...document.querySelectorAll('#dr-activity .sbe-aa-version')];const created=rows.find(r=>/Created with name/.test(r.textContent));const tile=(created||rows[rows.length-1]);tile.querySelector(\"[data-role='tile-toggle']\").click();tile.querySelector(\"[data-role='version-restore']\").click();");
    await waitFor(async () => {
      const now = await apiJson<Stub>(`/api/v1/data-responders/${encodeURIComponent(stub.id)}`);
      return now.body.topic === "activity.gui.original";
    }, { message: "Restore to put the original topic back" });
  } catch (error) {
    await saveShot(sess, "data-responder-activity");
    throw error;
  }
});
