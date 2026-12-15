import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { appAssistFetch } from "../lib/appAssist.ts";

async function get(path: string) {
  const response = await appAssistFetch(`${ENV.appAssistBase}${path}`, { signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  return { response, text };
}

test("APPASSIST-UC1 the complete repository use-case snapshot is available on App Assist", async () => {
  const { response, text } = await get("/data/use-case-catalogue.generated.json");
  assert.equal(response.status, 200);
  const catalogue = JSON.parse(text) as {
    totalUseCases: number;
    totalStories: number;
    cases: Array<{ id: string; story?: { useCaseId?: string } }>;
  };
  assert.ok(catalogue.totalUseCases > 100);
  assert.equal(catalogue.totalStories, catalogue.totalUseCases);
  assert.equal(catalogue.cases.length, catalogue.totalUseCases);
  assert.ok(catalogue.cases.every((row) => row.story?.useCaseId === row.id));
});

test("APPASSIST-UC2 the catalogue page renders the snapshot and improvement-story controls", async () => {
  const { response, text } = await get("/use-case-review.html");
  assert.equal(response.status, 200);
  assert.match(text, /\/data\/use-case-catalogue\.generated\.json/);
  assert.match(text, /id="catalogue-summary"/);
  assert.match(text, /id="download-story"/);
  assert.match(text, /not live certification/i);
});
