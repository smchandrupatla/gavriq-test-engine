// KAN-2238: Configuration > Users > Menu access (and the tenant's default menu items) offers
// exactly the console's workspace menus. "AI Authoring" and "Business Use Cases" moved to App
// Assist (IMP-ASSIST001), which has no sign-in and nothing to curate, but the API's key list
// still carried both, so the dialog offered two checkboxes that did nothing.
//
// API-level, against the deployed stack: the key list the screen is built from, a round trip of
// the full list, and the two retired keys being refused. The tenant's own default is restored.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

type Json = Record<string, any>;
type SignupSettings = { defaultMenuItems: string[]; allMenuKeys: string[] };

const RETIRED = ["aiAuthoring", "businessUseCases"];
let settingsPath = "";
let original: string[] = [];

const patch = (defaultMenuItems: unknown) =>
  apiJson<Json>(settingsPath, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ defaultMenuItems }) });

before(async () => {
  const tenants = await apiJson<Json>("/api/v1/admin/tenants");
  assert.equal(tenants.status, 200, JSON.stringify(tenants.body));
  const tenant = (tenants.body.data as Json[]).find((t) => t.slug === ENV.tenantSlug) ?? tenants.body.data[0];
  settingsPath = `/api/v1/admin/tenants/${tenant.id}/signup-settings`;
  const current = await apiJson<SignupSettings>(settingsPath);
  assert.equal(current.status, 200, JSON.stringify(current.body));
  original = current.body.defaultMenuItems;
});

after(async () => {
  if (settingsPath) await patch(original);
});

test("KAN-2238 Menu access: the curatable keys are the console's workspace menus (realistic path)", async () => {
  const settings = await apiJson<SignupSettings>(settingsPath);
  assert.equal(settings.status, 200);
  const keys = settings.body.allMenuKeys;
  // The served console menu is the reference: the same file the browser loads.
  const nav = await fetch(`${ENV.webBase}/js/sbe-nav.js`);
  assert.equal(nav.status, 200, "the console's menu definition must be served");
  // Run it the way a browser does (a classic script that sets window.SBE_NAV) and read the
  // top-level workspace entries, which are the menus app-nav.js shows or hides per user.
  const sandbox: Record<string, unknown> = {};
  sandbox.window = sandbox;
  vm.runInNewContext(await nav.text(), sandbox, { filename: "sbe-nav.js" });
  const served = sandbox.SBE_NAV as { workspace?: Array<{ key?: string }> } | undefined;
  assert.ok(served?.workspace, "the served sbe-nav.js did not set window.SBE_NAV.workspace");
  // Array.from, not .map: the served array belongs to the sandbox's own realm, and an array built
  // by its .map has that realm's prototype, which a strict deep comparison rejects even when the
  // contents are identical.
  const workspaceKeys = Array.from(served.workspace, (entry) => String(entry.key));
  assert.ok(workspaceKeys.length >= 10, `expected the workspace menu keys, found: ${workspaceKeys.join(", ")}`);
  assert.deepEqual(keys, workspaceKeys, "the keys offered for curation must be exactly the workspace menus the console shows, in order");
  for (const key of RETIRED) assert.equal(keys.includes(key), false, `${key} is not a console menu any more`);
  assert.ok(keys.includes("dataResponders"), "Data Responder is a workspace menu and must be curatable");
});

test("KAN-2238 Menu access: the full key list round-trips as the tenant default (edge case)", async () => {
  const settings = await apiJson<SignupSettings>(settingsPath);
  const all = settings.body.allMenuKeys;
  const saved = await patch(all);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.defaultMenuItems, all);
  const single = await patch([all[0]]);
  assert.equal(single.status, 200, JSON.stringify(single.body));
  assert.deepEqual(single.body.defaultMenuItems, [all[0]], "a one-entry default is the smallest list the screen can save");
});

test("KAN-2238 Menu access: a retired menu key is refused and the stored default is untouched (adversarial case)", async () => {
  const baseline = await patch(["overview", "testRuns"]);
  assert.equal(baseline.status, 200, JSON.stringify(baseline.body));
  for (const key of RETIRED) {
    const refused = await patch(["overview", key]);
    assert.ok(refused.status >= 400 && refused.status < 500, `${key} must be refused, got ${refused.status}: ${JSON.stringify(refused.body)}`);
    assert.match(JSON.stringify(refused.body), /Unknown menu item/, `the refusal for ${key} names the reason`);
  }
  const after = await apiJson<SignupSettings>(settingsPath);
  assert.deepEqual(after.body.defaultMenuItems, ["overview", "testRuns"], "a refused save must not change the stored default");
  const unauthenticated = await fetch(`${ENV.apiBase}${settingsPath}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ defaultMenuItems: ["overview"] }) });
  assert.ok([401, 403].includes(unauthenticated.status), `an unauthenticated caller must not change menu defaults, got ${unauthenticated.status}`);
});
