import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFixDefaultOn, resolveAutoFix } from '../apps/api/src/auto-fix-default.js';

test('an absent auto_fix means on only when the caller says so', () => {
  assert.deepEqual(resolveAutoFix(undefined, true), { enabled: true });
  assert.deepEqual(resolveAutoFix(null, true), { enabled: true });
  assert.equal(resolveAutoFix(undefined, false), null);
});

test('an explicit setting always wins over the default', () => {
  assert.equal(resolveAutoFix({ enabled: false }, true), null);
  assert.equal(resolveAutoFix({ enabled: 'false' }, true), null);
  assert.equal(resolveAutoFix({}, true), null);
  assert.deepEqual(resolveAutoFix({ enabled: true, max_attempts: 4 }, false), { enabled: true, max_attempts: 4 });
  assert.deepEqual(resolveAutoFix({ enabled: 'true', max_attempts: 'x' }, false), { enabled: true });
});

test('only a person-started run defaults on, and a rerun never opens its own loop', () => {
  assert.equal(autoFixDefaultOn('manual', {}), true);
  assert.equal(autoFixDefaultOn('manual', null), true);
  assert.equal(autoFixDefaultOn('manual', { auto_fix_parent: 'run-1' }), false);
  for (const s of ['regression-sweep', 'fix-case-loop', 'schedule', 'api', 'keep-busy', '', null, undefined]) assert.equal(autoFixDefaultOn(s as never, {}), false, String(s));
});
