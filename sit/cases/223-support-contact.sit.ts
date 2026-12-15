import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

// KAN-2635: the installation's one support email. An administrator sets it under Application configuration > App configs
// (Support email, PATCH /api/v1/settings/application-configs); GET /api/v1/support-contact is public on purpose, so a crashed
// or signed-out screen can still say where to write, and returns { email } and nothing else. The case restores whatever the
// stack held before it ran.

async function publicRead() {
  const res = await fetch(`${ENV.apiBase}/api/v1/support-contact`, { signal: AbortSignal.timeout(15000) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as { email?: string | null } };
}
const patch = (supportEmail: unknown) =>
  apiJson<{ saved?: boolean; supportEmail?: string | null; error?: { code?: string; fields?: Record<string, string> } }>("/api/v1/settings/application-configs", {
    method: "PATCH", body: JSON.stringify({ value: "", supportEmail }),
  });

test("SUP-1 the public read needs no session and returns the address only; an administrator sets, refuses and clears it", async () => {
  const before = (await publicRead()).body.email ?? null;
  try {
    const anonymous = await publicRead();
    assert.equal(anonymous.status, 200, "no session needed");
    assert.deepEqual(Object.keys(anonymous.body), ["email"], "the address only, nothing else");

    for (const bad of ["a@example.com, b@example.com", "Support <help@example.com>", "help@example.com\nbcc: x@example.com", "not-an-address", `${"a".repeat(250)}@example.com`]) {
      const refused = await patch(bad);
      assert.equal(refused.status, 422, `refused: ${JSON.stringify(bad).slice(0, 40)}`);
      assert.ok(refused.body.error?.fields && "supportEmail" in refused.body.error.fields, "the 422 names the supportEmail field");
    }
    assert.equal((await publicRead()).body.email ?? null, before, "a refused save changes nothing");

    const saved = await patch("sit-support@example.com");
    assert.equal(saved.status, 200);
    assert.equal(saved.body.supportEmail, "sit-support@example.com");
    assert.deepEqual((await publicRead()).body, { email: "sit-support@example.com" });

    const cleared = await patch("");
    assert.equal(cleared.status, 200);
    assert.deepEqual((await publicRead()).body, { email: null }, "blank clears it");
  } finally {
    await patch(before ?? "");
  }
});

test("SUP-2 the Help pages, the crash banner script and the configuration field are served, and none hard-codes an address", async () => {
  const get = async (path: string) => {
    const res = await screenFetch(`${ENV.webBase}${path}`, { signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 200, path);
    return res.text();
  };
  const script = await get("/support-contact.js");
  assert.match(script, /sbeSupport/);
  assert.match(script, /contact your administrator|FALLBACK_WHO/);
  assert.match(await get("/help.html"), /Report a problem/);
  assert.match(await get("/help.html"), /support-contact\.js/);
  assert.match(await get("/help/topics.js"), /report-a-problem/);
  assert.match(await get("/configuration-app-configs.html"), /data-field="supportEmail"/);
  assert.match(await get("/index.html"), /support-contact\.js/);
  for (const path of ["/help.html", "/help/topics.js", "/support-contact.js"]) {
    const found = ((await get(path)).match(/[A-Za-z0-9._+'-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g) ?? []).filter((a) => a !== "help@example.com" && a !== "support@example.com");
    assert.deepEqual(found, [], `${path} carries no hard-coded address`);
  }
});
