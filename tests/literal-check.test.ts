import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCaseLiteral } from '../apps/api/src/catalog/literal-check.js';

const ROW = `{ code: 'TS-FORM', path: '/test-suite-form.html', name: 'Test suite form' }`;

test('a well-formed case or page row is accepted', () => {
  assert.equal(checkCaseLiteral(`{ key: 'K', name: 'n', steps: [{ action: 'navigate', value: '/' }], tags: ['a'] }`), null);
  assert.equal(checkCaseLiteral(ROW, 'page-row'), null);
  assert.equal(checkCaseLiteral(`{ code: 'A', path: '/a.html', name: 'A', publicPage: true }`, 'page-row'), null);
});

test('the 2026-12-20 junk replacements are refused', () => {
  const junk1 = '{"title":"New feeder","selector":"h1:visible","text":"New data feeder"},\n```\n\nKeep `title` as "New feeder", since that is the real tab title.\n\nSeparately, line 355 has a stray object, `{"title":"New drill set","selector":".opsc-crumbs b:visible",...},';
  assert.ok(checkCaseLiteral(junk1, 'page-row'));
  assert.match(checkCaseLiteral('{"title":"New drill set","selector":".opsc-crumbs b:visible","text":"New drill set"}', 'page-row')!, /missing code, path, name/);
});

test('prose, fences, two objects and unbalanced text are refused', () => {
  assert.match(checkCaseLiteral('```js\n{ key: "K" }\n```')!, /fence/);
  assert.ok(checkCaseLiteral(`{ key: 'K' }, { key: 'L' }`));
  assert.ok(checkCaseLiteral(`{ key: 'K', steps: [ }`));
  assert.ok(checkCaseLiteral(`Here is the fix: { key: 'K' }`));
  assert.equal(checkCaseLiteral('  '), 'the replacement is empty');
});

test('a case without a key, or a page row with a computed value, is refused', () => {
  assert.match(checkCaseLiteral(`{ name: 'n' }`)!, /missing key/);
  assert.match(checkCaseLiteral(`{ code: 'A', path: base + '/a', name: 'A' }`, 'page-row')!, /path must be a plain string/);
});
