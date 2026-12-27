// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// The Sand Bench keepalive (scripts/ops/sandbench-keepalive.mjs): what one pass starts and what it builds. No Docker is run here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PROJECT, SERVICES, imageOf, parseComposeConfig, parseComposePs, planKeepalive } from "../scripts/ops/sandbench-keepalive.mjs";

const CONFIG = parseComposeConfig(JSON.stringify({
  services: {
    db: { image: "sandbench-postgres:16-cron", build: { context: "." }, environment: { POSTGRES_PASSWORD: "x" } },
    api: { build: { context: "." } },
    web: { build: { context: "." } },
    "app-assist-db": { image: "sandbench-postgres:16-cron" },
    "app-assist": { image: "sandbench-app-assist:dev", build: { context: "." } },
    dbviewer: { image: "sandbench-dbviewer:dev", build: { context: "." } },
    testhub: { image: "sandbench-testhub:dev", build: { context: "." } },
  },
}));
const all = (state: string) => SERVICES.map((service) => ({ service, state }));

test("a stack that is all running needs nothing", () => {
  assert.deepEqual(planKeepalive(SERVICES, all("running"), CONFIG, () => true), { start: [], build: [] });
  assert.deepEqual(planKeepalive(SERVICES, all("restarting"), CONFIG, () => true).start, [], "a restarting container is not started again");
});

test("stopped or missing services are started; only those whose image is gone are built", () => {
  const containers = [
    ...all("running").filter((c) => !["api", "web", "testhub", "app-assist-db"].includes(c.service)),
    { service: "api", state: "exited" },
    { service: "web", state: "created" },
    { service: "app-assist-db", state: "exited" },
    { service: "other", state: "exited" },
  ];
  const present = (image: string) => image !== `${PROJECT}-web` && image !== "sandbench-testhub:dev";
  assert.deepEqual(planKeepalive(SERVICES, containers, CONFIG, present), { start: ["api", "web", "app-assist-db", "testhub"], build: ["web", "testhub"] });
});

test("after the nightly stop every service starts, and an image with no build section is never built", () => {
  const plan = planKeepalive(SERVICES, all("exited"), CONFIG, () => false);
  assert.deepEqual(plan.start, SERVICES);
  assert.ok(!plan.build.includes("app-assist-db"), "made by db's build in the same pass, or pulled");
  assert.equal(imageOf(CONFIG, "api"), "sand-bench-enterprise-api", "compose's name for a build-only service");
});

test("compose ps output is read in both of its shapes", () => {
  const rows = [{ Service: "db", State: "running", Name: "x" }, { Service: "api", State: "Exited" }];
  assert.deepEqual(parseComposePs(rows.map((r) => JSON.stringify(r)).join("\n")), [{ service: "db", state: "running" }, { service: "api", state: "exited" }]);
  assert.deepEqual(parseComposePs(JSON.stringify(rows)), parseComposePs(rows.map((r) => JSON.stringify(r)).join("\r\n")));
  assert.deepEqual(parseComposePs(""), []);
  assert.throws(() => parseComposePs("Error response from daemon"), /not JSON/);
});

test("the config keeps only each service's image and whether it builds, never a setting's value", () => {
  assert.deepEqual(CONFIG.db, { image: "sandbench-postgres:16-cron", build: true });
  assert.ok(!JSON.stringify(CONFIG).includes("POSTGRES_PASSWORD"));
});

test("every service kept alive is one the README's start command names", () => {
  const readme = readFileSync(path.join(import.meta.dirname, "..", "deploy", "sandbench-local", "README.md"), "utf8");
  const up = readme.match(/--profile standalone-tools up -d --build ([^\n]+)/)?.[1]?.trim().split(/\s+/) ?? [];
  for (const s of SERVICES) assert.ok(up.includes(s), `${s} is not in the README's up command`);
});
