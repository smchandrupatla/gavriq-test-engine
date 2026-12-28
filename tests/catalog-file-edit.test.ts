/**
 * Two fixes to cases in one catalogue file must both survive, and rejecting one fix must undo only that fix
 * (audit finding 8: the old code read, waited on the database, then wrote, and a reject restored the whole file).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { editCatalogFile } from '../apps/api/src/catalog/file-edit.js';

const A = "{ key: 'A-1', steps: [] }";
const B = "{ key: 'B-2', steps: [] }";
const A2 = "{ key: 'A-1', steps: [{ wait_ms: 1 }] }";
const B2 = "{ key: 'B-2', steps: [{ wait_ms: 2 }] }";

function catalogueFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'file-edit-')), 'cases.ts');
  writeFileSync(file, `export const CASES = [\n  ${A},\n  ${B},\n];\n`);
  return file;
}
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('two fixes to one file at once both stay, even when the first one fails to record and is put back', async () => {
  const file = catalogueFile();
  const failing = editCatalogFile(file, A, A2, async () => { await later(30); throw new Error('database down'); });
  const second = editCatalogFile(file, B, B2, async () => {});
  await assert.rejects(failing, /database down/);
  assert.equal(await second, null);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(B2), 'the second fix must not be wiped by the first one being put back');
  assert.ok(text.includes(A) && !text.includes(A2), 'the fix whose record failed must not stay on disk');

  assert.deepEqual(await Promise.all([editCatalogFile(file, A, A2, async () => {}), editCatalogFile(file, B2, B, async () => {})]), [null, null]);
  assert.ok(readFileSync(file, 'utf8').includes(A2) && readFileSync(file, 'utf8').includes(B));
});

test('rejecting one fix undoes only that case and keeps a later fix in the same file', async () => {
  const file = catalogueFile();
  assert.equal(await editCatalogFile(file, A, A2, async () => {}), null);
  assert.equal(await editCatalogFile(file, B, B2, async () => {}), null);
  assert.equal(await editCatalogFile(file, A2, A, async () => {}), null); // the reject: the inverse of A's own edit
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(A) && text.includes(B2), text);
  // A's fix text is gone now (the case changed since), so a second undo is refused and nothing is written.
  assert.match(String(await editCatalogFile(file, A2, A, async () => { throw new Error('must not commit'); })), /not in the file/);
  assert.equal(readFileSync(file, 'utf8'), text);
});
