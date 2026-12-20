// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Live proof for KAN-2769, KAN-2771 and KAN-2702: a visitor with no session is shown the sign-in page and the legal
// pages only. Every other screen of the web portal and of App Assist, and every proxied desk, sends the visitor to
// sign-in (or answers 401) instead of drawing its content. The page list comes from the pentest inventory, so a
// new screen is covered without editing this case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { screensOf, baseFor } from "../lib/pentest/inventory.ts";
import { ENV } from "../lib/env.ts";

const PUBLIC_FILES = new Set(["index.html", "legal.html", "terms.html", "privacy.html", "cookies.html"]);
const DESKS = ["/kafka-desk/", "/mq-desk/", "/api-desk/", "/swagger/", "/rule-canvas-desk/", "/security-desk/", "/docs-desk/", "/testhub/", "/test-engine/"];
const get = (url: string) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) });

/** True when the answer is a refusal a visitor cannot read content from: a redirect to sign-in or a 401/403. */
const refused = (res: Response) => [401, 403].includes(res.status) || (res.status === 302 && /^\/(login|$|\?)/.test(res.headers.get("location") ?? ""));

test("PG-01 the sign-in page and the four legal pages are open to a visitor", async () => {
  for (const p of ["/", "/legal.html", "/terms.html", "/privacy.html", "/cookies.html"]) {
    const res = await get(`${ENV.webBase}${p}`);
    assert.ok([200, 302].includes(res.status), `${p} answered ${res.status}`);
    if (res.status === 302) assert.match(res.headers.get("location") ?? "", /^\/v\//, `${p} may only redirect to its shielded address`);
  }
});

test("PG-02 an operator screen sends a visitor to sign-in", async () => {
  const res = await get(`${ENV.webBase}/configuration-users.html`);
  assert.equal(res.status, 302);
  const shielded = res.headers.get("location") ?? "";
  const page = await get(`${ENV.webBase}${shielded}`);
  assert.ok(refused(page), `the shielded page answered ${page.status} ${page.headers.get("location") ?? ""}`);
});

test("PG-03 every proxied desk asks for a sign-in", async () => {
  for (const desk of DESKS) assert.ok(refused(await get(`${ENV.webBase}${desk}`)), `${desk} is open to a visitor`);
});

test("PG-04 the page-pass cookie is never handed to a visitor without a sign-in", async () => {
  const res = await get(`${ENV.webBase}/`);
  assert.equal(/sbe_pg=/.test(res.headers.get("set-cookie") ?? ""), false);
});

test("PG-05 no screen of either portal draws its content for a visitor", async () => {
  const leaked: string[] = [];
  for (const portal of ["web", "app-assist"] as const) {
    for (const screen of screensOf(portal)) {
      if (PUBLIC_FILES.has(screen.file)) continue;
      const res = await get(`${baseFor(screen)}${screen.shieldPath ?? screen.path}`);
      if (res.status === 200 && !/name="(password|token)"|id="gate"/.test(await res.text())) leaked.push(`${portal} ${screen.file}`);
    }
  }
  assert.deepEqual(leaked, [], `${leaked.length} screen(s) served to a visitor:\n${leaked.join("\n")}`);
});
