/**
 * A rewritten case must go into its catalogue file exactly as written, and a catalogue file must never be left as
 * invalid code. Regression for 2026-12-20/21: text.replace(before, after) gave "$'" in the new text its special
 * meaning ("everything after the match") and pasted the rest of the file into the case; three files were merged broken.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCatalogFileText, spliceCaseText } from '../apps/api/src/catalog/literal-check.js';
import { brokenCatalogFiles, catalogSyntaxError } from '../scripts/check-catalog-syntax.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = [
  'export const CASES = [',
  "  { key: 'A-1', steps: [{ expect_json: [{ path: 'id', exists: true }] }] },",
  "  { key: 'B-2', steps: [] },",
  '];',
  '',
].join('\n');
const BEFORE = "{ key: 'A-1', steps: [{ expect_json: [{ path: 'id', exists: true }] }] }";

test('a replacement that contains $\' $& $` $$ and $1 is written exactly as given', () => {
  const after = "{ key: 'A-1', steps: [{ expect_json: [{ path: 'id', matches: '^req-[0-9]+$' }, { path: 'a', equals: '$&' }, { path: 'b', equals: '$`' }, { path: 'c', equals: '$$' }, { path: 'd', equals: '$1' }] }] }";
  const out = spliceCaseText(FILE, BEFORE, after);
  assert.ok('text' in out, JSON.stringify(out));
  assert.equal(out.text, FILE.split(BEFORE).join('\u0000').replace('\u0000', () => after));
  assert.equal(out.text.split('\n').length, FILE.split('\n').length, 'the file must not grow by pasted-in lines');
  assert.equal(out.text.split("key: 'B-2'").length, 2, 'the case after the edited one must appear exactly once');
  // What the old code did, so this test fails if somebody puts text.replace(before, after) back.
  assert.notEqual(FILE.replace(BEFORE, after), out.text);
});

test('the text to replace must be in the file exactly once', () => {
  assert.match((spliceCaseText(FILE, "{ key: 'NOPE' }", "{ key: 'X' }") as { error: string }).error, /not in the file/);
  const twice = FILE.replace("{ key: 'B-2', steps: [] }", () => BEFORE);
  assert.match((spliceCaseText(twice, BEFORE, "{ key: 'A-1' }") as { error: string }).error, /more than once/);
  assert.match((spliceCaseText(FILE, '', "{ key: 'X' }") as { error: string }).error, /no text to replace/);
});

test('a replacement that would leave the file as invalid code is refused, and a damaged file is reported', () => {
  assert.match((spliceCaseText(FILE, BEFORE, "{ key: 'A-1', steps: [ }") as { error: string }).error, /no longer be valid code/);
  const damaged = FILE.replace('];', () => "];\n }], expected_body_contains: 'x' },");
  assert.match((spliceCaseText(damaged, BEFORE, "{ key: 'A-1' }") as { error: string }).error, /already not valid code/);
  assert.equal(checkCatalogFileText(FILE), null);
  assert.match(String(checkCatalogFileText(damaged)), /^line \d+: /);
  assert.match(String(catalogSyntaxError(damaged)), /^line \d+: /);
});

test('every catalogue file in the repository is valid code', () => {
  assert.deepEqual(brokenCatalogFiles(ROOT), []);
  const dir = resolve(ROOT, 'apps/api/src/catalog');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) assert.equal(checkCatalogFileText(readFileSync(resolve(dir, f), 'utf8'), f), null, f);
});

test('no catalogue write uses text.replace with a replacement string', () => {
  for (const f of ['apps/api/src/routes/fix-proposals.ts', 'apps/api/src/routes/quality-reviews.ts']) {
    const src = readFileSync(resolve(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /\.replace\(\s*before\s*,\s*after\s*\)/, `${f} must cut and join (spliceCaseText), not replace(before, after)`);
  }
});
