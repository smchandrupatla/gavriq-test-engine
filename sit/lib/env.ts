function trimSlash(url: string): string {
  return url.replace(/\/$/, "");
}

export const ENV = {
  apiBase: trimSlash(process.env.SIT_API_BASE || "http://api:8787"),
  testhubBase: trimSlash(process.env.SIT_TESTHUB_BASE || "http://testhub:8091"),
  webBase: trimSlash(process.env.SIT_WEB_BASE || "http://web:80"),
  // Sand Bench Aurora: a separate portal, its own service in docker-compose.yml, sharing
  // the same backend API. Kept as its own ENV entry so Aurora cases never fall back to
  // the existing console's webBase if this is ever left unset.
  auroraBase: trimSlash(process.env.SIT_AURORA_BASE || "http://web-aurora:80"),
  dbviewerBase: trimSlash(process.env.SIT_DBVIEWER_BASE || "http://dbviewer:8090"),
  // KAN-2422: every DB viewer route except /health needs its shared secret. SIT_DBVIEWER_TOKEN, or DBVIEWER_TOKEN so a
  // hosted service in the same env group needs no second variable. Empty sends no credential (the viewer then answers 401/503).
  dbviewerToken: process.env.SIT_DBVIEWER_TOKEN || process.env.DBVIEWER_TOKEN || "",
  // KAN-2423: the SIT console's own shared secret, used by the cases that call the console itself.
  consoleBase: trimSlash(process.env.SIT_CONSOLE_BASE || "http://sit-console:8098"),
  consoleToken: process.env.SIT_CONSOLE_TOKEN || "",
  // App Assist: the independently deployable, login-free dev-tooling portal (AGENTS.md "App
  // Assist" / IMP-ASSIST001). Dev-only -- never part of a client release -- but still SIT-covered
  // like every other service here.
  appAssistBase: trimSlash(process.env.SIT_APP_ASSIST_BASE || "http://app-assist:8101"),
  // The product collapsed to one hidden tenant and dropped the tenant field from
  // login entirely (2026-10-02); tenantSlug is no longer read anywhere but is left
  // here rather than removed, in case a SIT case still references {{tenantSlug}}.
  tenantSlug: process.env.SIT_TENANT_SLUG || "default",
  username: process.env.SIT_USERNAME || "admin",
  // Must match dev/demo-seed/sand-bench-demo-tenants-users.json's temporaryPassword.
  password: process.env.SIT_PASSWORD || "password",
  messageTypeCode: process.env.SIT_MESSAGE_TYPE || "pain.001.001.09",
  // Per-request time budget for the targets. 5 s suits a stack that is already up; a free hosted instance that has gone
  // to sleep needs far longer for its first answer, so SIT_REQUEST_TIMEOUT_MS raises it (KAN-2383).
  requestTimeoutMs: Math.min(Math.max(Number(process.env.SIT_REQUEST_TIMEOUT_MS) || 5000, 1000), 120000),
  // Performance cases (91-performance-soak, 92-performance-burst) are bounded-duration by
  // design -- see those files for why. Defaults are kept short so they don't meaningfully
  // slow down a normal Test Engine run; raise SIT_SOAK_DURATION_MS (and friends) for a
  // deliberate, longer endurance check run outside the regular CI/deploy-gate path.
  soakDurationMs: Number(process.env.SIT_SOAK_DURATION_MS) || 15000,
  soakConcurrency: Number(process.env.SIT_SOAK_CONCURRENCY) || 3,
  burstSize: Number(process.env.SIT_BURST_SIZE) || 30,
  burstWaves: Number(process.env.SIT_BURST_WAVES) || 3,
  burstWaveGapMs: Number(process.env.SIT_BURST_WAVE_GAP_MS) || 500,
  // IMP-INT002: DEV.QUEUE.1 is a real, point-to-point IBM MQ queue -- unlike Kafka's per-run
  // random consumer group, there is no independent read position per test run, so a message
  // the outbound-only check (126/127/128's first test) PUTs and never consumes sits there until
  // something else GETs it. 127's inbound test drains the queue of any such leftover before
  // producing its own message, so the live poller's very next real message is guaranteed to be
  // the one this run actually cares about. Matches the shared stack's own mqmgr port
  // (docker-compose.yml) by default; compose.e2e.yml's isolated stack remaps it to 29443.
  mqRestBase: (process.env.SIT_MQ_REST_BASE || "https://localhost:9443").replace(/\/$/, ""),
  mqUser: process.env.SIT_MQ_REST_USER || "app",
  mqPassword: process.env.SIT_MQ_REST_PASSWORD || "passw0rd",
  mqQmgr: process.env.SIT_MQ_QMGR || "QM1",
};

export const SERVICES: Array<{ name: string; healthUrl: string }> = [
  { name: "main application (api)", healthUrl: `${ENV.apiBase}/health` },
  { name: "test hub (MQ/Kafka/API mimic)", healthUrl: `${ENV.testhubBase}/health` },
  { name: "db viewer", healthUrl: `${ENV.dbviewerBase}/health` },
  { name: "web front end", healthUrl: `${ENV.webBase}/index.html` },
  { name: "app assist", healthUrl: `${ENV.appAssistBase}/health` },
];
