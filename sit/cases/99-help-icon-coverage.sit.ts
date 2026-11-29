import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSource } from "../lib/pentest/browser.ts";
import { screensOf, baseFor } from "../lib/pentest/inventory.ts";

// Standing help-icon audit (AGENTS.md / docs/use-cases/STANDARD.md "Help and Narrative",
// 2026-11-07): every apps/web screen must load the scripts that render the one visible,
// consistently styled help icon (#sbe-help-nav, apps/web/public/js/help-bind.js) and the
// use-case-generated content it opens (apps/web/public/help/use-case-topics.generated.js
// and apps/web/public/help/topics.js). This reuses sit/lib/pentest/inventory.json -- the
// same screen inventory the penetration sweeps already use -- so a newly added web screen
// is covered automatically, the same way tests/help-icon-everywhere.test.ts covers it at
// commit-gate time from the raw files. This case instead fetches the deployed, server-
// rendered HTML, so it also catches a build/bundling step that drops the script tags.
//
// Scoped to the web portal (web-aurora is a separate portal this change did not touch;
// see AGENTS.md's client-acceptance-loop note on Aurora scoping).
test("every deployed web screen serves the help-icon and generated-help-content scripts", async () => {
  const failures: string[] = [];
  for (const screen of screensOf("web")) {
    const path = screen.shieldPath ?? screen.path;
    const res = await fetchSource(path, baseFor(screen));
    if (res.status !== 200) continue; // redirects/shielded pages covered by the pentest sweeps
    for (const needle of ["/help/topics.js", "/help/use-case-topics.generated.js", "/js/help-bind.js"]) {
      if (!res.text.includes(needle)) failures.push(`${screen.file}: missing ${needle}`);
    }
  }
  assert.deepEqual(failures, [], `${failures.length} web screen(s) missing a help script:\n${failures.join("\n")}`);
});
