/**
 * The engine is its own application (owner decision, 2026-12-26): it does not link to an application under test or to its
 * App Assist, hand code to one, or load one's code. It reaches an application only over the address in its environment.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir: string, wanted: RegExp): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile() && wanted.test(f.name) && !f.parentPath.includes('node_modules'))
  .map((f) => relative(ROOT, join(f.parentPath, f.name)));

test('no engine screen links to an application or its App Assist', () => {
  const bad = files('apps/api/public', /\.(html|js)$/).flatMap((f) =>
    [...readFileSync(join(ROOT, f), 'utf8').matchAll(/["'`(](?:https?:\/\/[^"'`\s)]*(?:onrender\.com|sandbench|sand-bench|gavriq-sfs)[^"'`\s)]*|\/assist\/)/gi)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(bad, []);
});

test('no engine program loads code from outside this repository', () => {
  const bad = files('apps', /\.(ts|mjs|js)$/).filter((f) => !f.includes('public')).flatMap((f) =>
    [...readFileSync(join(ROOT, f), 'utf8').matchAll(/^\s*(?:import|export)\b[^'"\n]*?from\s*['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/gm)]
      .map((m) => resolve(ROOT, dirname(f), (m[1] ?? m[2])!)).filter((target) => relative(ROOT, target).startsWith('..')).map((target) => `${f}: ${target}`));
  assert.deepEqual(bad, []);
});
