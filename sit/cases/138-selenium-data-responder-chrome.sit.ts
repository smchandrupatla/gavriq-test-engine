// Data Responder chrome defects (Story KAN-2409; KAN-2411 banner clipping, KAN-2412 Audit missing
// from the sidebar, KAN-2413 hard-coded "Analyst" role, KAN-2414 raw actor id), proved through
// the deployed GUI as an administrator. Unit-level proof: tests/data-responder-chrome-fixes.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { pageText, saveShot, sharedBrowser, waitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const created: string[] = [];
after(async () => {
  for (const id of created) {
    const row = await apiJson<{ etag?: string; status?: string }>(`/api/v1/data-responders/${encodeURIComponent(id)}`);
    if (row.status === 200 && row.body.status !== "archived") {
      await apiJson(`/api/v1/data-responders/${encodeURIComponent(id)}/archive`, { method: "POST", headers: { "if-match": row.body.etag || "" }, body: "{}" });
    }
  }
});

test("Data Responder pages: banner is not clipped, Audit is in the sidebar, the header shows a real role, the audit actor is a name", async (t) => {
  if (!(await browser.available("data-responder-chrome"))) { t.skip(browser.reason); return; }
  // Enough stubs that the page is taller than the viewport (the condition that clipped the banner).
  for (let i = 0; i < 3; i += 1) {
    const made = await apiJson<{ id: string }>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: correlationId("SIT-DR-chrome"), topic: "chrome.sit" }) });
    assert.equal(made.status, 201);
    created.push(made.body.id);
  }
  const sess = await browser.open("/data-responders.html");
  try {
    await waitFor(async () => (await pageText(sess)).includes("New stub"), { message: "the All stubs page" });

    // KAN-2411: the banner is at least as tall as its own contents.
    const clipped = await sess.exec(
      "const head=document.querySelector('.df-head');if(!head)return 'no banner';const h=head.getBoundingClientRect();const kids=[...head.querySelectorAll('h1,a,button')].map(e=>e.getBoundingClientRect().bottom);return Math.max(...kids)>h.bottom+1?'clipped':'ok';"
    );
    assert.equal(clipped, "ok", "the banner must show its title and the New stub button in full");

    // KAN-2412: Audit is listed under Data Responder for an administrator.
    const auditLinks = await sess.exec("return [...document.querySelectorAll('a[href=\"/data-responder-audit.html\"]')].length;");
    assert.ok(Number(auditLinks) >= 1, "Data Responder > Audit must be in the sidebar for an administrator");

    // KAN-2413: the role under the name is a real role (or empty), never the hard-coded "Analyst".
    const role = await sess.exec("const r=document.querySelector('.opsc-user-role');return r?r.textContent.trim():null;");
    assert.notEqual(role, "Analyst", "the header must not invent an Analyst role");

    // KAN-2414: the audit page shows the person, not the user id.
    await browser.open("/data-responder-audit.html");
    await waitFor(async () => /event\(s\)\./.test(await pageText(sess)), { message: "the audit trail to load" });
    const text = await pageText(sess);
    assert.ok(!/\buser_demo_admin\b/.test(text.replace(/title=.*/g, "")), "the actor column must show a name, not the raw user id");
  } catch (error) {
    await saveShot(sess, "data-responder-chrome");
    throw error;
  }
});
