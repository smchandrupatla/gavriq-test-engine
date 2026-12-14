import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("apps/api/public/catalog/app.js", "utf8");

test("Create run offers the three run modes and states the identity cap", () => {
  assert.match(app, /Same case\(s\) on all workers/);
  assert.match(app, /Endurance window \(repeat for a time\)/);
  assert.match(app, /at most 15 of the environment's 20/);
});

test("the two new modes need an explicit case selection", () => {
  assert.match(app, /function explicitCaseCount/);
  assert.match(app, /Choose one or more cases above to use the other modes/);
});

test("the form sends the mode with the dry run and with the run, and shows the estimated finish", () => {
  assert.match(app, /modeBody=runModeBody\(f\);if\(modeBody\)body\.mode=modeBody/g);
  assert.equal((app.match(/if\(modeBody\)body\.mode=modeBody/g) || []).length, 2);
  assert.match(app, /Estimated finish:/);
});

test("the Workers view says why idle workers are idle", () => {
  assert.match(app, /\/api\/v1\/workers\/allocation/);
  assert.match(app, /allocBanner/);
});

test("the run summary exposes each worker's endurance progress", () => {
  assert.match(readFileSync("apps/api/src/routes/trigger.ts", "utf8"), /progress: e\.metadata\?\.endurance_progress/);
});
