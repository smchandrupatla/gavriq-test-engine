/**
 * The engine refuses a case that writes on an environment that declares write_api: prohibited, whatever the case's tags
 * or safety category (run-guards.ts writesData and writeRefusal; trigger.ts, executions.ts and test-bench.ts call them).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeRefusal, writesData } from '../apps/api/src/run-guards.ts';

const read = { key: 'R', steps: [{ action: 'request', method: 'POST', url: '{{api}}/v1/auth/dev-login' }, { action: 'request', method: 'GET', url: '{{api}}/v1/alerts' }] };
const write = { key: 'W', steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login' }, { action: 'request', method: 'post', url: '{{api}}/v1/cases' }] };
const cleanupWrite = { key: 'C', steps: [{ action: 'request', method: 'GET', url: '{{api}}/x' }], validation_rules: { cleanup_steps: [{ action: 'request', method: 'DELETE', url: '{{api}}/x/1' }] } };
const ui = { key: 'U', steps: [{ action: 'navigate', value: '{{web}}/' }, { action: 'click', selector: 'button' }] };

describe('write guard', () => {
  it('counts a POST, PUT, PATCH or DELETE as a write, in the steps or the cleanup, but not a sign-in', () => {
    assert.equal(writesData(read), false);
    assert.equal(writesData(write), true);
    assert.equal(writesData(cleanupWrite), true);
    assert.equal(writesData(ui), false);
    assert.equal(writesData({}), false);
  });

  it('refuses the writers where writes are prohibited, and nothing elsewhere', () => {
    const cases = [read, write, cleanupWrite, ui];
    assert.equal(writeRefusal({ key: 'standing', safety_policy: { write_api: 'prohibited', functional_smoke: 'allowed' } }, cases),
      'Environment standing prohibits writes (write_api: prohibited); these cases write: W, C.');
    assert.equal(writeRefusal({ key: 'sandbox', safety_policy: { write_api: 'allowed' } }, cases), null);
    assert.equal(writeRefusal({ key: 'open', safety_policy: null }, cases), null);
    assert.equal(writeRefusal({ key: 'standing', safety_policy: { write_api: 'prohibited' } }, [read, ui]), null);
  });
});
