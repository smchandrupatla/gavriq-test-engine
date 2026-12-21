// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Docker-host acceptance check for the development reset. It inspects the live
// published listeners without creating sessions or rotating credentials during a suite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The deployed development project must offer both endpoints solely over loopback.
test("the demo reset deployment publishes web and API on localhost", {
  skip: process.env.SIT_LOCAL_DOCKER !== "1" && "requires the development Docker host",
}, () => {
  const compose = fileURLToPath(new URL("../../docker-compose.yml", import.meta.url));
  for (const [service, port, expected] of [["web", "80", "127.0.0.1:8080"], ["api", "8787", "127.0.0.1:8787"]] as const) {
    const published = execFileSync("docker", ["compose", "-p", "sand-bench-enterprise", "-f", compose, "port", service, port], { encoding: "utf8" });
    assert.equal(published.trim(), expected);
  }
});
