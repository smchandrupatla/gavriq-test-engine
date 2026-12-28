import { test } from 'node:test';
import assert from 'node:assert/strict';
import { substitute } from '../apps/worker/src/runners/http.ts';

// One fill-in rule for every runner (API, browser, agent, load), so a case reads the same wherever it runs.
test('{{name}} is filled from the test data; a missing or empty-handed name stays visible', () => {
  const vars = { api: 'http://sb', user: 'ana', gone: null } as unknown as Record<string, string>;
  assert.equal(substitute('{{api}}/users/{{ user }}', vars), 'http://sb/users/ana');
  assert.equal(substitute('{{api}}/{{nope}}', vars), 'http://sb/{{nope}}');
  assert.equal(substitute('{{gone}}', vars), '{{gone}}', 'a null value is a gap, not the word "null"');
});
