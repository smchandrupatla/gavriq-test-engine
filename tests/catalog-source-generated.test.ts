import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCaseSource } from '../apps/api/src/routes/catalog-source.js';

test('a case written out in full still resolves to its own literal, not to a table row', () => {
  const src = findCaseSource('SB-E2E-GUI-RESPONSIVE-GATE-DESKTOP-1920');
  assert.ok(src);
  assert.equal(src.generated_from, undefined);
  assert.match(src.text, /key: 'SB-E2E-GUI-RESPONSIVE-GATE-DESKTOP-1920'/);
});

test('a generated responsive case resolves to the PAGES row that produces it', () => {
  const src = findCaseSource('SB-E2E-GUI-RESP-MOB-GATE-FF');
  assert.ok(src, 'the generated case has a patchable source');
  assert.equal(src.file, 'apps/api/src/catalog/sandbench-e2e-gui-cases.ts');
  assert.deepEqual([src.generated_from?.table, src.generated_from?.code], ['PAGES', 'GATE']);
  assert.match(src.text, /^\{ code: 'GATE'/);
  assert.equal(src.file_text.slice(src.file_text.indexOf(src.text), src.file_text.indexOf(src.text) + src.text.length), src.text);
});

test('a page code with a hyphen is matched whole, not cut at the hyphen', () => {
  const src = findCaseSource('SB-E2E-GUI-RESP-TBP-NOT-PROD-WK');
  assert.equal(src?.generated_from?.code, 'NOT-PROD');
  assert.equal(findCaseSource('SB-E2E-GUI-SNAP-NOT-PROD-CR')?.generated_from?.code, 'NOT-PROD');
  assert.equal(findCaseSource('SB-E2E-GUI-ELEM-NOT-PROD-TITLE')?.generated_from?.code, 'NOT-PROD');
});

test('every viewport and browser of one page lands on the same row, so a fix is made once', () => {
  const a = findCaseSource('SB-E2E-GUI-RESP-MXS-HELP-CR');
  const b = findCaseSource('SB-E2E-GUI-RESP-K4-HELP-SF');
  assert.ok(a && b);
  assert.equal(a.text, b.text);
  assert.equal(a.start_line, b.start_line);
});

test('a key that matches neither a literal nor a generated family has no source', () => {
  assert.equal(findCaseSource('SB-E2E-GUI-RESP-MOB-NO-SUCH-PAGE-CR'), null);
  assert.equal(findCaseSource('SB-API-GET-LAKE-EVENTS'), null);
  assert.equal(findCaseSource('SIT-73_SELENIUM_WORK_ITEMS_RUNS_RULES-RB19'), null);
});
