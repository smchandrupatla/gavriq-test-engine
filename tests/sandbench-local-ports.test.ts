/**
 * The local Sand Bench must be movable off its default host ports (5432, 8787, 8080) without editing code, because
 * another stack on the same machine can hold them. These checks pin the four places that have to agree: the port
 * overlay, the engine's compose settings, the seed that writes the addresses into the sand-bench-local environment,
 * and the host scripts that call Sand Bench directly.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

test('the port overlay replaces (does not add to) the three published ports and defaults to Sand Bench\'s own', () => {
  const y = read('deploy/sandbench-local/compose.ports.yaml');
  for (const [service, variable, own, inner] of [['db', 'SB_LOCAL_DB_PORT', '5432', '5432'], ['api', 'SB_LOCAL_API_PORT', '8787', '8787'], ['web', 'SB_LOCAL_WEB_PORT', '8080', '80']] as const) {
    const block = new RegExp(`\\n  ${service}:\\r?\\n    ports: !override\\r?\\n      - "127\\.0\\.0\\.1:\\$\\{${variable}:-${own}\\}:${inner}"`);
    assert.match(y, block, `${service} must publish only on loopback, on ${variable} (default ${own})`);
  }
});

test('the engine is told the same addresses the seed writes into the environment', () => {
  const compose = read('compose.yaml');
  assert.match(compose, /SB_LOCAL_WEB_URL: \$\{SB_LOCAL_WEB_URL:-http:\/\/127\.0\.0\.1:8080\}/);
  assert.match(compose, /SB_LOCAL_API_URL: \$\{SB_LOCAL_API_URL:-http:\/\/127\.0\.0\.1:8787\}/);
  const seed = read('apps/api/src/seed-realistic-catalog.ts');
  assert.match(seed, /web: localUrl\('SB_LOCAL_WEB_URL', 'http:\/\/127\.0\.0\.1:8080'\)/);
  assert.match(seed, /api: localUrl\('SB_LOCAL_API_URL', 'http:\/\/127\.0\.0\.1:8787'\)/);
});

test('host scripts that call Sand Bench directly follow SB_LOCAL_API_URL', () => {
  for (const f of ['scripts/gpw-accounts.mjs', 'scripts/fix-case-loop.mjs']) {
    const src = read(f);
    assert.match(src, /process\.env\.SB_LOCAL_API_URL/, f);
    assert.doesNotMatch(src, /fetch\('http:\/\/127\.0\.0\.1:8787/, `${f} must not call a fixed address`);
  }
});
