#!/usr/bin/env node
/**
 * Consolidated entrypoint for the Test Engine + SIT console single deployable.
 *
 * Both apps keep running as their own, unmodified Node entrypoints (apps/api/src/server.ts
 * and sit/console.mjs), each bound to an internal-only port. This process supervises them
 * as independent child processes (restarting one does not touch the other) and reverse
 * proxies a single external port to whichever child owns a request's path — everything
 * under /sit goes to the console, everything else to the API. That process-level split is
 * what preserves sit-console's documented "keeps reporting the app is down while it's
 * down" property even though both now ship in one image/container: a crash in one child's
 * event loop does not take the other's down, only killing this whole process (i.e.
 * stopping the container) stops both.
 */
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';

const EXTERNAL_PORT = Number(process.env.PORT || 8787);
const EXTERNAL_HOST = process.env.HOST || '0.0.0.0';
const API_INTERNAL_PORT = Number(process.env.API_INTERNAL_PORT || 18787);
const SIT_INTERNAL_PORT = Number(process.env.SIT_INTERNAL_PORT || 18098);
const RESTART_DELAY_MS = 1000;

let shuttingDown = false;
const children = new Map();

function prefixed(name, chunk) {
  return chunk
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => `[${name}] ${line}`)
    .join('\n') + '\n';
}

function startChild(name, command, args, env) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.set(name, child);
  child.stdout.on('data', (chunk) => process.stdout.write(prefixed(name, chunk)));
  child.stderr.on('data', (chunk) => process.stderr.write(prefixed(name, chunk)));
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[supervisor] ${name} exited (code=${code} signal=${signal}); restarting in ${RESTART_DELAY_MS}ms`);
    setTimeout(() => startChild(name, command, args, env), RESTART_DELAY_MS);
  });
}

// `npx tsx file` leaves two wrapper processes (npm exec and the tsx launcher, about 110 MB resident each) in front of the real
// one. In a 512 MB container that is the difference between a long run finishing and the platform killing the whole service
// (observed 2026-12-07: repeated "oomKilled, memoryLimit 512Mi" during a 1,886-case run). `node --import tsx` loads the same
// TypeScript without the wrappers. A heap cap per child makes a leak restart that one child under the supervisor instead of
// taking the container down; set ENGINE_*_HEAP_MB=0 to remove a cap.
const tsxArgs = (file, heapMbEnv, heapMbDefault) => {
  const heap = Number(process.env[heapMbEnv] ?? heapMbDefault);
  return [...(heap > 0 ? [`--max-old-space-size=${heap}`] : []), '--import', 'tsx', file];
};

startChild('api', process.execPath, tsxArgs('apps/api/src/server.ts', 'ENGINE_API_HEAP_MB', 192), {
  PORT: String(API_INTERNAL_PORT),
  HOST: '127.0.0.1',
  // The API proxies SIT runs to the console; without this it looks on :8098, where
  // nothing listens inside this container.
  SIT_CONSOLE_BASE: process.env.SIT_CONSOLE_BASE || `http://127.0.0.1:${SIT_INTERNAL_PORT}`,
});

startChild('sit', 'node', ['sit/console.mjs'], {
  PORT: String(SIT_INTERNAL_PORT),
});

// Render's free plan has no background worker, so without this the portal reports "No live worker (no heartbeat in the
// last 90s)" and every run waits in the queue (KAN-2388). ENGINE_EMBEDDED_WORKER=1 runs the multi-runner worker as a third
// child of this container, talking to the API over loopback. WORKER_BROWSERS=off keeps it to the cases that fit in the
// free plan's 512 MB (HTTP, API, SIT files without a browser, performance): a browser case is skipped with a reason instead of
// taking the whole container down. Compose and a paid plan keep running the separate worker image with browsers.
if (process.env.ENGINE_EMBEDDED_WORKER === '1') {
  startChild('worker', process.execPath, tsxArgs('apps/worker/src/worker.ts', 'ENGINE_WORKER_HEAP_MB', 160), {
    TEST_ENGINE_API: `http://127.0.0.1:${API_INTERNAL_PORT}`,
    WORKER_ID: process.env.WORKER_ID || 'render-embedded',
    WORKER_MAX_CONCURRENCY: process.env.WORKER_MAX_CONCURRENCY || '1',
    WORKER_BROWSERS: process.env.WORKER_BROWSERS || 'off',
    WORKER_HTTP_MIN_INTERVAL_MS: process.env.WORKER_HTTP_MIN_INTERVAL_MS || '',
    WORKER_HTTP_CHALLENGE_RETRIES: process.env.WORKER_HTTP_CHALLENGE_RETRIES || '',
    WORKER_IN_CONTAINER: 'false',
  });
}

const proxy = createServer((req, res) => {
  const targetPort = req.url && (req.url === '/sit' || req.url.startsWith('/sit/') || req.url.startsWith('/sit?'))
    ? SIT_INTERNAL_PORT
    : API_INTERNAL_PORT;
  const upstream = httpRequest(
    { host: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers: req.headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );
  upstream.on('error', (err) => {
    if (res.headersSent) { res.end(); return; }
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream_unavailable', message: err.message }));
  });
  req.pipe(upstream);
});

proxy.listen(EXTERNAL_PORT, EXTERNAL_HOST, () => {
  console.log(`[supervisor] proxy on http://${EXTERNAL_HOST}:${EXTERNAL_PORT} — / -> api:${API_INTERNAL_PORT}, /sit -> sit:${SIT_INTERNAL_PORT}`);
});

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[supervisor] received ${signal}, shutting down`);
  for (const child of children.values()) child.kill(signal);
  proxy.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
