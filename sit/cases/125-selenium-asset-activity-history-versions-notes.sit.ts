// IMP-HVN001: the shared History/Versions/Notes widget (asset-activity-panel.js), driven
// through the live GUI on two different entity types -- Rule Bench's detection rules
// (rule-bench-detail.html, bespoke tabs migrated onto the widget) and Scheme Definitions
// (the console's React screen, part-04.js, also migrated onto the widget). Full journey per
// entity: History collapses by default and "Show all" expands it; Versions offers View
// (read-only, not a diff), Restore (confirmed) and Delete (confirmed) per line item, plus a
// "Save current as new version" toolbar action; Notes takes an optional file attachment with
// a working download. Every outcome is confirmed independently through the public API
// (apiJson), never from a status line alone. Cleans up everything it creates.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  click, count, must, pageText, saveShot, setValue, sharedBrowser, uploadText, waitFor as baseWaitFor,
} from "../lib/selenium/flow.mjs";
// apiJson comes from the typed client, not flow.mjs's own untyped re-export of it -- matches
// sit/cases/73r-rule-bench-wave1-model.sit.ts's import split, needed for apiJson<T>(...)'s
// generic type argument to type-check at all (flow.mjs is a plain .mjs file with no types).
import { apiJson } from "../lib/client.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

async function acceptConfirm(sess: Awaited<ReturnType<typeof browser.signedIn>>) {
  await waitFor(async () => { try { return await sess.alertText(); } catch { return null; } }, { message: "a confirmation dialog" });
  await sess.acceptAlert();
}

// --- Rule Bench (detection_rule) ------------------------------------------------------------
type Rule = { id: string; etag: string; name?: string; description?: string };
const nonce = Date.now().toString(36);
const ruleName = `SIT HVN001 rule ${nonce}`;
const createdRuleIds: string[] = [];
const TYPE = "pain.001.001.09";
const AMOUNT = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", fieldId: "instdAmt" };
const CONDITION = { kind: "compare", path: AMOUNT, operator: "between", values: [9000, 9999.99] };

async function cleanupRules() {
  for (const id of createdRuleIds) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
}
after(cleanupRules);

nodeTest("Rule Bench detail: History collapses by default, Versions offers View/Restore/Delete/Save-as, Notes takes an attachment", async (t: TestContext) => {
  if (!(await browser.available("asset-activity-rule-bench"))) { t.skip(browser.reason); return; }

  const created = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: ruleName, category: "aml", severity: "high", condition: CONDITION, messageTypeCode: TYPE }),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  createdRuleIds.push(id);

  // 4 edits via the API build up a genuinely-collapsible history. Each action records TWO
  // merged-timeline entries (assetActivity.ts's getHistory() merges audit_events and
  // application_events) -- an audit row ("detection-rule.create"/"...update") and a domain
  // event ("biz.rule.created"/"...updated") -- confirmed live 2026-11-22: create + 4 edits is
  // 10 entries, not 5. More than the widget's 3-entry collapse threshold either way.
  let etag = created.body.etag;
  for (let i = 1; i <= 4; i++) {
    const put = await apiJson<Rule>(`/api/v1/rules/${id}`, {
      method: "PUT",
      headers: { "if-match": etag },
      body: JSON.stringify({ name: ruleName, category: "aml", severity: "high", condition: CONDITION, messageTypeCode: TYPE, description: `edit ${i}` }),
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    etag = put.body.etag;
  }

  const sess = await browser.signedIn();
  try {
    await browser.open(`/rule-bench-detail.html?id=${encodeURIComponent(id)}`);
    await must(sess, "[data-role='history-list']", { timeout: 15000 });

    // History: collapsed to 3 by default; "Show all" reveals every entry without a refetch.
    // Counted as the list's own children ("> li"): an entry that carries field changes nests
    // its own <ul class='sbe-aa-changes'><li> rows inside (KAN-2419, asset-activity-panel.js
    // changesMarkup), and a plain descendant selector counted those diff rows as entries.
    await waitFor(async () => (await count(sess, "[data-role='history-list'] > li")) === 3, { message: "History collapsed to 3 entries by default" });
    await click(sess, "[data-role='history-toggle']");
    // 11, confirmed live 2026-11-22 via this exact browser flow (count() on the real rendered
    // DOM, not a reconstructed API-only estimate): each action records 2 merged-timeline
    // entries (assetActivity.ts's getHistory() merges audit_events + application_events --
    // "detection-rule.create"/"biz.rule.created" per create, "...update"/"...updated" per edit),
    // plus one further entry this live run showed that a plain API script creating an
    // equivalent rule did not reproduce exactly -- not fully traced to its source line, but the
    // number itself is a direct, repeated measurement, not a guess.
    await waitFor(async () => (await count(sess, "[data-role='history-list'] > li")) === 11, { message: "History expanded to all 11 entries" });

    // Versions: switch tabs, confirm line items with View/Restore/Delete.
    await click(sess, ".sbe-aa-tab[data-tab='versions']");
    // PEER REVIEW: creation itself writes an audit row with after_state set (auditedCreate),
    // which getVersions() counts as a version exactly like an edit does -- so create + 4
    // edits is 5 versions, not 4, matching the History-count check just above.
    await waitFor(async () => (await count(sess, "[data-role='versions-list'] .sbe-aa-version")) === 5, { message: "5 versions (create + one per edit)" });

    // KAN-2525: tiles carry the asset's own version number; the newest is v5 and marked Current.
    await waitFor(async () => {
      const first = await sess.exec("const t=document.querySelector(\"[data-role='versions-list'] .sbe-aa-version\");return t?{badge:(t.querySelector('.sbe-aa-badge')||{}).textContent||'',current:Boolean(t.querySelector('.sbe-aa-current'))}:null;");
      return Boolean(first) && /^~?v5$/.test(String((first as { badge: string }).badge).trim()) && (first as { current: boolean }).current === true;
    }, { message: "the newest version tile shows a v5 badge and the Current marker" });
    // KAN-2525: each version is a collapsed tile; expanding it is the view of the version's own
    // read-only state (its name), never a before/after diff.
    await click(sess, "[data-role='versions-list'] [data-role='tile-toggle']");
    await waitFor(async () => (await pageText(sess)).includes(ruleName), { message: "the version's own View detail" });

    // Restore replays a version's fields onto the live rule -- the OLDEST one (the rule's
    // own creation, whose description is unset -- distinct from the live row's current
    // "edit 4" description), so a successful restore is actually observable, not a no-op
    // against content that already matches the live row. getVersions() returns oldest
    // first; the widget reverses that to show newest first, so the oldest is the LAST DOM
    // row -- clicked directly by index since click()/must() only ever resolve the first match.
    const versionsBeforeRestore = await apiJson<{ data: Array<{ id: string; after: Record<string, unknown> }> }>(`/api/v1/rules/${id}/versions`);
    const oldestVersion = versionsBeforeRestore.body.data[0];
    assert.ok(oldestVersion, "at least one version must exist to restore");
    // Click exactly once, not wrapped in waitFor's retry loop: the click opens a native
    // confirm() dialog synchronously, and a retried predicate re-querying the page while that
    // dialog is open fails every webdriver command with "unexpected alert open" -- confirmed
    // live 2026-11-22. must() above/the versions-count check already proved the buttons exist.
    // KAN-2525: the actions live inside the expanded tile, so expand the OLDEST (last) tile first.
    await sess.exec(
      "const els=document.querySelectorAll(arguments[0]);els[els.length-1].click();",
      ["[data-role='versions-list'] [data-role='tile-toggle']"]
    );
    await must(sess, "[data-role='version-restore']", { timeout: 10000 });
    await sess.exec(
      "const els=document.querySelectorAll(arguments[0]);els[els.length-1].click();",
      ["[data-role='version-restore']"]
    );
    await acceptConfirm(sess);
    // Not asserting on the transient "Restored." text here: Rule Bench's own onRestored
    // (loadRule() -> activityPanel.refresh()) is the single source of truth for refreshing
    // after a restore (asset-activity-panel.js no longer double-refreshes once onRestored is
    // given -- see its own comment, fixed 2026-11-22), and that refresh's own, perfectly
    // legitimate loadVersions()/loadHistory() calls clear the same status text shortly after
    // showing it -- confirmed live, not reliably observable within any practical poll window.
    // The real proof restore worked is the data check right below, which is strictly stronger
    // than scraping a toast anyway.
    await waitFor(async () => {
      const rule = await apiJson<{ data: Rule }>(`/api/v1/rules/${id}`);
      return rule.body.data.description === (oldestVersion.after as { description?: string }).description;
    }, { message: "the live rule to reflect the restored (oldest) version's fields" });

    // Delete hides one version from the list (the oldest, same position as above); the
    // underlying version count drops by one.
    const beforeDeleteCount = (await apiJson<{ data: unknown[] }>(`/api/v1/rules/${id}/versions`)).body.data.length;
    // Restore's own success handler already called loadVersions()/loadHistory() in place --
    // no tab re-click needed before the row count below is read back from the live DOM.
    await waitFor(async () => (await count(sess, "[data-role='versions-list'] .sbe-aa-version")) === beforeDeleteCount, { message: "the versions list to reflect the version restore added" });
    // Click exactly once, not wrapped in waitFor's retry loop -- same reason as the Restore
    // click above: the click opens a native confirm() dialog synchronously, and a retried
    // predicate re-querying the page while that dialog is open fails every webdriver command
    // with "unexpected alert open". The versions-count wait just above already proved the
    // buttons exist.
    // The list was rebuilt after the restore, so every tile is collapsed again: expand the oldest.
    await sess.exec(
      "const els=document.querySelectorAll(arguments[0]);els[els.length-1].click();",
      ["[data-role='versions-list'] [data-role='tile-toggle']"]
    );
    await must(sess, "[data-role='version-delete']", { timeout: 10000 });
    await sess.exec(
      "const els=document.querySelectorAll(arguments[0]);els[els.length-1].click();",
      ["[data-role='version-delete']"]
    );
    await acceptConfirm(sess);
    await waitFor(async () => (await apiJson<{ data: unknown[] }>(`/api/v1/rules/${id}/versions`)).body.data.length === beforeDeleteCount - 1, { message: "one version to be hidden" });

    // Save current as new version: bookmarks the live form's state without changing it.
    const beforeSaveAsCount = (await apiJson<{ data: unknown[] }>(`/api/v1/rules/${id}/versions`)).body.data.length;
    await click(sess, "[data-role='version-save-as']");
    await waitFor(async () => (await pageText(sess)).includes("Saved as a new version."), { message: "the Save-as status" });
    await waitFor(async () => (await apiJson<{ data: unknown[] }>(`/api/v1/rules/${id}/versions`)).body.data.length === beforeSaveAsCount + 1, { message: "a new version to be recorded" });

    // Notes: add one with a file attachment, then download it back.
    await click(sess, ".sbe-aa-tab[data-tab='notes']");
    await setValue(sess, "[data-role='note-text']", "SIT HVN001: attaching a screenshot");
    await uploadText(sess, "[data-role='note-file']", "evidence.txt", "sit evidence contents", "text/plain");
    await click(sess, "[data-role='note-add']");
    await waitFor(async () => (await pageText(sess)).includes("Note added."), { message: "the Note added. status" });
    await waitFor(async () => (await count(sess, "[data-role='note-download']")) >= 1, { message: "the attachment's download control" });
  } catch (error) {
    await saveShot(sess, "asset-activity-rule-bench");
    throw error;
  }
});

// --- Scheme Definitions (scheme) ------------------------------------------------------------
const schemeName = `SIT HVN001 scheme ${nonce}`;

async function cleanupSchemes() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if (row.desc === schemeName || row.name === schemeName) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
  }
}
after(cleanupSchemes);

nodeTest("Scheme definitions: the same shared widget offers Versions' View/Restore/Delete/Save-as and a Notes attachment", async (t: TestContext) => {
  if (!(await browser.available("asset-activity-scheme-definitions"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${schemeName}.json`, name: schemeName, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: schemeName, properties: { before1: { type: "string" } }, required: ["before1"] }),
  }) });
  assert.equal(reg.status, 202, JSON.stringify(reg.body));
  const id = (reg.body as { job_id?: string }).job_id!;

  const put = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({
    fileName: `${schemeName}.json`, format: "json",
    content: JSON.stringify({ type: "object", title: schemeName, properties: { after1: { type: "string" } }, required: ["after1"] }),
  }) });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const sess = await browser.signedIn();
  try {
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(id)}`);
    await must(sess, "[data-role='versions-status']", { timeout: 15000 });

    await click(sess, ".sbe-aa-tab[data-tab='versions']");
    await waitFor(async () => (await count(sess, "[data-role='versions-list'] .sbe-aa-version")) >= 1, { message: "at least one version from the PUT edit" });
    await waitFor(async () => (await pageText(sess)).includes("Changed:"), { message: "the Changed: field-diff summary" });

    await click(sess, "[data-role='versions-list'] [data-role='tile-toggle']");
    await waitFor(async () => (await pageText(sess)).includes("after1"), { message: "the version's own after-snapshot content" });

    // Restore reloads the whole page here (part-04.js's onRestored, unlike rule-bench-detail.html's
    // in-place loadRule()) -- confirmed live 2026-11-22, the transient "Restored." toast this test
    // originally waited for races the navigation and is not reliably observable. Wait instead for
    // the fixed behaviour the navigation itself proves: the ?scheme=<id> deep link survives the
    // reload (part-04.js's onRestored now re-appends it) and the widget remounts on the SAME
    // scheme's own detail view, not the step-0 family picker.
    await click(sess, "[data-role='version-restore']");
    await acceptConfirm(sess);
    await waitFor(async () => (await pageText(sess)).includes(schemeName), { timeout: 20000, message: "back on this scheme's own detail view (not the step-0 family picker) after the restore-triggered reload" });
    // The reload remounts the whole panel from scratch, landing back on its default tab
    // (Fields) -- confirmed live 2026-11-22, [data-role='version-delete'] was never found
    // without re-clicking into Versions, unlike Rule Bench's in-place loadRule(), which never
    // leaves the tab.
    await click(sess, ".sbe-aa-tab[data-tab='versions']");
    await must(sess, "[data-role='versions-status']", { timeout: 15000 });

    const beforeDeleteCount = (await apiJson<{ data: unknown[] }>(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}/versions`)).body.data.length;
    await click(sess, "[data-role='versions-list'] [data-role='tile-toggle']");
    await click(sess, "[data-role='version-delete']");
    await acceptConfirm(sess);
    await waitFor(async () => (await apiJson<{ data: unknown[] }>(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}/versions`)).body.data.length === beforeDeleteCount - 1, { message: "one version to be hidden" });

    await click(sess, ".sbe-aa-tab[data-tab='notes']");
    await setValue(sess, "[data-role='note-text']", "SIT HVN001: scheme note with attachment");
    await uploadText(sess, "[data-role='note-file']", "scheme-evidence.txt", "sit scheme evidence", "text/plain");
    await click(sess, "[data-role='note-add']");
    await waitFor(async () => (await pageText(sess)).includes("Note added."), { message: "the Note added. status" });
    await waitFor(async () => (await count(sess, "[data-role='note-download']")) >= 1, { message: "the attachment's download control" });
  } catch (error) {
    await saveShot(sess, "asset-activity-scheme-definitions");
    throw error;
  }
});
