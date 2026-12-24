import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesOnlyNotes, withoutNotes } from '../apps/api/src/fix-patch-kind.ts';

// The answer the fixer gave 46 times on 2026-12-24: the entry unchanged, only its note longer.
const before = `{ code: 'DATA-FEEDER-FORM',   path: '/data-feeder-form.html',                  name: 'Data feeder form' /* NOTE: not fixable from this entry (thirty-ninth check). */ }`;
const notesOnly = `{ code: 'DATA-FEEDER-FORM',   path: '/data-feeder-form.html',                  name: 'Data feeder form' /* NOTE: not fixable from this entry, and still not applied. Re-checked 2026-12-24 (fortieth check). */ }`;

test('an answer that only rewrites a note changes nothing', () => {
  assert.equal(changesOnlyNotes(before, notesOnly), true);
});

test('an answer that adds, drops or respaces notes still changes nothing', () => {
  assert.equal(changesOnlyNotes(before, `{ code: 'DATA-FEEDER-FORM', path: '/data-feeder-form.html', name: 'Data feeder form' }`), true);
  assert.equal(changesOnlyNotes(`{\n  a: 1, // why\n  b: 2\n}`, `{ a: 1,\n  // a longer why\n  b: 2 }`), true);
});

test('an answer that changes a value is a real change', () => {
  assert.equal(changesOnlyNotes(before, before.replace("'Data feeder form'", "'New data feeder'")), false);
  assert.equal(changesOnlyNotes(`{ steps: [see('#a')] }`, `{ steps: [see('#a'), see('#b')] }`), false);
});

test('comment marks inside strings are kept, so a changed address is a real change', () => {
  assert.equal(withoutNotes(`{ url: 'http://a/b' }`), `{url:'http://a/b'}`);
  assert.equal(changesOnlyNotes(`{ url: 'http://a/b' }`, `{ url: 'http://a/c' }`), false);
  assert.equal(changesOnlyNotes('{ t: `/* not a note */` }', '{ t: `/* still not a note, changed */` }'), false);
});
