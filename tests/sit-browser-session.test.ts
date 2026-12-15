// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The browser helper the SIT cases share signs in once per file. Another sign-in can end that session
// (the product keeps five per user), so opening a page must notice and sign in again (KAN-2784).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openStillSignedIn } from "../sit/lib/selenium/flow.mjs";
import { ENV } from "../sit/lib/env.ts";

/** A stand-in browser session that records what was asked of it; `status` answers the session check. */
function fakeBrowser(status: number) {
  const calls: string[] = [];
  const sess = {
    async go(url: string) { calls.push(`go ${url}`); },
    async exec(script: string) {
      if (script.includes("/api/v1/session/page")) { calls.push("check"); return status; }
      calls.push("forget");
      return null;
    },
  };
  return { sess, calls, signIn: async () => { calls.push("sign in"); } };
}

const page = `${ENV.webBase}/message-designer-saved.html`;

test("a page opened on a live session is opened once and nobody signs in", async () => {
  const { sess, calls, signIn } = fakeBrowser(204);
  await openStillSignedIn(sess, page, signIn);
  assert.deepEqual(calls, [`go ${page}`, "check"]);
});

test("an ended session is signed in again and the page is opened again", async () => {
  const { sess, calls, signIn } = fakeBrowser(401);
  await openStillSignedIn(sess, page, signIn);
  assert.deepEqual(calls, [`go ${page}`, "check", "forget", "sign in", `go ${page}`]);
});

test("a page on another origin is opened without asking about the web session", async () => {
  const { sess, calls, signIn } = fakeBrowser(401);
  await openStillSignedIn(sess, "http://portal.invalid/screen", signIn);
  assert.deepEqual(calls, ["go http://portal.invalid/screen"]);
});
