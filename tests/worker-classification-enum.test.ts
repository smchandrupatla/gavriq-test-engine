/**
 * A classification the worker reports must be a value the database enum accepts.
 *
 * execution_results.classification is the enum failure_classification. A worker that reports a value outside it makes
 * POST /api/v1/executions/:id/results answer 500 ("invalid input value for enum"), the worker retries it forever, and
 * the execution never finishes: it holds its place at the front of the queue and every run behind it stalls (seen on
 * the Render engine 2026-12-07: a browser case skipped with the classification "environment" hung every sb-e2e-gui
 * execution). The API now maps an unknown value to "unknown" instead of failing, and this test keeps the worker honest.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { normaliseClassification, FAILURE_CLASSIFICATIONS } from '../apps/api/src/classification.js';

const root = path.resolve(import.meta.dirname, '..');

/** The enum as the database ends up with it: the CREATE TYPE list plus every ALTER TYPE ... ADD VALUE. */
function enumValuesFromSchema(): Set<string> {
  const sql = readFileSync(path.join(root, 'apps/api/src/db/schema.sql'), 'utf8');
  const client = readFileSync(path.join(root, 'apps/api/src/db/client.ts'), 'utf8');
  const values = new Set<string>();
  const create = sql.match(/CREATE TYPE failure_classification AS ENUM \(([\s\S]*?)\)/);
  assert.ok(create, 'schema.sql defines failure_classification');
  for (const m of (create?.[1] ?? '').matchAll(/'([a-z_]+)'/g)) values.add(m[1] as string);
  for (const m of sql.matchAll(/ALTER TYPE failure_classification ADD VALUE IF NOT EXISTS '([a-z_]+)'/g)) values.add(m[1] as string);
  for (const m of client.matchAll(/failure_classification ADD VALUE IF NOT EXISTS '([a-z_]+)'/g)) values.add(m[1] as string);
  return values;
}

function workerSources(): string[] {
  const dir = path.join(root, 'apps/worker/src');
  const files = [path.join(dir, 'worker.ts'), path.join(dir, 'case-deadline.ts'), path.join(dir, 'case-shape.ts')];
  for (const f of readdirSync(path.join(dir, 'runners'))) if (f.endsWith('.ts')) files.push(path.join(dir, 'runners', f));
  return files;
}

test('every classification literal the worker and its runners report is a value of the failure_classification enum', () => {
  const allowed = enumValuesFromSchema();
  const bad: string[] = [];
  for (const file of workerSources()) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/classification\s*[:=]\s*(?:[^'"\n]*\?\s*)?'([a-z_]+)'/g)) {
      if (!allowed.has(m[1] as string)) bad.push(`${path.relative(root, file)}: '${m[1]}'`);
    }
  }
  assert.deepEqual(bad, [], `classifications the database enum does not have: ${bad.join(', ')}`);
});

test('the API-side list of classifications is exactly the database enum', () => {
  assert.deepEqual([...FAILURE_CLASSIFICATIONS].sort(), [...enumValuesFromSchema()].sort());
});

test('normaliseClassification maps the old worker spellings and any unknown value instead of letting the insert fail', () => {
  assert.equal(normaliseClassification('environment'), 'environment_problem');
  assert.equal(normaliseClassification('runner_crash'), 'infrastructure_failure');
  assert.equal(normaliseClassification('timeout'), 'timeout');
  assert.equal(normaliseClassification('something_new'), 'unknown');
  assert.equal(normaliseClassification(null), null);
  assert.equal(normaliseClassification(undefined), null);
  assert.equal(normaliseClassification(''), null);
});
