import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

// Test coverage screen (IMP-TCG007), live: the standalone page is served with its landmarks and
// script, its read API answers an administrator and refuses anyone without a session. The
// Selenium screen walk (61-selenium-screens) covers opening it from Configuration; the heatmap
// against a mocked matrix is tests/gui/test-coverage.spec.ts.

test("TCG-SCR1 the Test coverage page is served with its heatmap landmarks and script", async () => {
  const res = await screenFetch(`${ENV.webBase}/test-coverage.html`, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-sbe-page="testCoverage"/);
  for (const id of ["tc-status", "tc-repo", "tc-cycle", "tc-matrix", "tc-rows"]) assert.ok(html.includes(`id="${id}"`), id);
  const js = await fetch(`${ENV.webBase}/js/test-coverage.js`, { signal: AbortSignal.timeout(15000) });
  assert.equal(js.status, 200);
});

test("TCG-SCR2 the screen's read API answers an administrator and refuses no session", async () => {
  const repos = await apiJson<{ data: unknown[] }>("/api/v1/test-coverage/repos");
  assert.equal(repos.status, 200);
  assert.ok(Array.isArray(repos.body.data));
  for (const path of ["/api/v1/test-coverage/repos", "/api/v1/test-coverage/repos/00000000-0000-0000-0000-000000000000/cycles", "/api/v1/test-coverage/repos/00000000-0000-0000-0000-000000000000/matrix"]) {
    const anon = await fetch(`${ENV.apiBase}${path}`, { signal: AbortSignal.timeout(15000) });
    assert.equal(anon.status, 401, `${path} without a session`);
  }
});

test("TCG-SCR3 the gap register tab is served and its API answers an administrator and refuses no session", async () => {
  const html = await (await screenFetch(`${ENV.webBase}/test-coverage.html`, { signal: AbortSignal.timeout(15000) })).text();
  for (const id of ["tc-tab-gaps", "tc-panel-gaps", "tc-gap-rows", "tc-wf-form", "tc-wf-reason", "tc-wf-approver", "tc-wf-expires"]) assert.ok(html.includes(`id="${id}"`), id);
  const gaps = await apiJson<{ data: unknown[]; total: number }>("/api/v1/test-coverage/gaps");
  assert.equal(gaps.status, 200);
  assert.ok(Array.isArray(gaps.body.data));
  const waivers = await apiJson<{ data: unknown[] }>("/api/v1/test-coverage/waivers");
  assert.equal(waivers.status, 200);
  for (const path of ["/api/v1/test-coverage/gaps", "/api/v1/test-coverage/waivers", "/api/v1/test-coverage/waivers/export?repoId=x"]) {
    const anon = await fetch(`${ENV.apiBase}${path}`, { signal: AbortSignal.timeout(15000) });
    assert.equal(anon.status, 401, `${path} without a session`);
  }
});
